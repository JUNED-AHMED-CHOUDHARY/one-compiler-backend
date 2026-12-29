import ENV from "../../config/ENV";
import { ShutdownPriority } from "../../types/services/shutdownManger";
import { MAX_MEMORY_LIMIT_KB } from "../../zodValidations/variablesUsedInValidations";
import { logger } from "../logger";
import { shutDownManager } from "../shutDownManager/shutDownManager";

import { ContainerExec } from "./containerExec";
import { dockerClient } from "./dockerClient";
import { SUPPORTED_PROGRAMMING_LANGUAGES } from "./types";

const POOL_CONFIG = {
  javascript: { image: "node:22-alpine", poolSize: ENV.POOL_SIZE.JS_POOL_SIZE },
  python: { image: "python:3.11-alpine", poolSize: ENV.POOL_SIZE.PYTHON_POOL_SIZE },
  cpp: { image: "gcc:13", poolSize: ENV.POOL_SIZE.CPP_POOL_SIZE }
} as const;

const MAX_USES_PER_CONTAINER = 50;
const CPUS_PER_CONTAINER = 0.5;
const MAX_ACQUIRE_REPLACEMENTS = 8;
/** How long a run waits for a busy container before failing (BullMQ then retries the job). */
const ACQUIRE_WAIT_IN_MS = 30_000;
const ACQUIRE_POLL_INTERVAL_IN_MS = 100;
const MAX_SPAWN_ATTEMPTS = 3;
const SPAWN_RETRY_DELAY_IN_MS = 500;
/** After the quick attempts a slot keeps retrying in the background, e.g. when Docker is not ready yet after a reboot. */
const SPAWN_BACKGROUND_RETRY_DELAY_IN_MS = 5_000;

/** "nobody": numeric, because the images do not share a common unprivileged user name. */
const SANDBOX_UID = 65534;

/**
 * Kill whatever the last run left behind (kill -1 spares PID 1 and this shell), empty the writable folders,
 * then fail unless only those two processes and no files remain. A failed scrub recycles the container.
 */
const SCRUB_COMMAND = [
  "kill -9 -1 2>/dev/null",
  "find /workspace /dev/shm -mindepth 1 -delete",
  'set -- /proc/[0-9]*; [ $# -le 2 ] && [ -z "$(find /workspace /dev/shm -mindepth 1)" ]'
].join("; ");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface ContainerState {
  name: string;
  language: string;
  uses: number;
}

export type ReleaseOptions = {
  /** Force recycle (TLE, crashed workload, contaminated sandbox). */
  recycle?: boolean;
};

export class WarmPoolManager {
  private static instance: WarmPoolManager;

  private freeContainers: Map<string, ContainerState[]> = new Map();
  private busyContainers: Map<string, ContainerState> = new Map();
  private isShuttingDown = false;

  private constructor() {
    Object.keys(POOL_CONFIG).forEach((language) => this.freeContainers.set(language, []));
  }

  public static getInstance(): WarmPoolManager {
    if (!WarmPoolManager.instance) {
      WarmPoolManager.instance = new WarmPoolManager();
    }
    return WarmPoolManager.instance;
  }

  public async initialize() {
    logger.info("🚀 Initializing Strict Docker Warm Pool (Engine API)...");

    await this.cleanupAllContainers();
    this.isShuttingDown = false;

    const startupPromises: Promise<void>[] = [];

    for (const [language, config] of Object.entries(POOL_CONFIG)) {
      for (let i = 0; i < config.poolSize; i++) {
        const containerName = `warm_${language}_${i}`;
        startupPromises.push(this.spawnContainer(containerName, language, config.image));
      }
    }

    await Promise.allSettled(startupPromises);
    logger.info("✅ Warm Pool initialized via Docker Engine API.");
  }

  private async spawnContainer(name: string, language: string, image: string, attemptsLeft = MAX_SPAWN_ATTEMPTS - 1): Promise<void> {
    try {
      try {
        await dockerClient.getContainer(name).remove({ force: true });
      } catch {
        /* not present */
      }

      const created = await dockerClient.createContainer({
        name,
        Image: image,
        Cmd: ["tail", "-f", "/dev/null"],
        WorkingDir: "/workspace",
        User: `${SANDBOX_UID}:${SANDBOX_UID}`,
        HostConfig: {
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges:true"],
          Memory: MAX_MEMORY_LIMIT_KB * 1024,
          MemorySwap: MAX_MEMORY_LIMIT_KB * 1024, // same as Memory = no swap
          NanoCpus: Math.floor(CPUS_PER_CONTAINER * 1e9),
          NetworkMode: "none",
          PidsLimit: 64,
          ReadonlyRootfs: true,
          AutoRemove: true,
          Tmpfs: {
            "/workspace": `rw,exec,nosuid,nodev,size=50m,uid=${SANDBOX_UID},gid=${SANDBOX_UID},mode=700`
          }
        }
      });

      await created.start();
      this.freeContainers.get(language)?.push({ name, language, uses: 0 });
      logger.info(`🐳 Spun up idle container: ${name}`);
    } catch (error) {
      logger.error(`❌ Failed to start container ${name}:`, error);
      if (this.isShuttingDown) return;

      if (attemptsLeft <= 0) {
        setTimeout(() => void this.spawnContainer(name, language, image, 0), SPAWN_BACKGROUND_RETRY_DELAY_IN_MS).unref();
        return;
      }

      await sleep(SPAWN_RETRY_DELAY_IN_MS);
      await this.spawnContainer(name, language, image, attemptsLeft - 1);
    }
  }

  /** Take a free container, waiting for one to come back when all are busy. */
  private async takeFreeContainer(language: SUPPORTED_PROGRAMMING_LANGUAGES): Promise<ContainerState> {
    const deadline = Date.now() + ACQUIRE_WAIT_IN_MS;

    while (!this.isShuttingDown) {
      const container = this.freeContainers.get(language)?.shift();
      if (container) return container;
      if (Date.now() >= deadline) throw new Error(`Queue exhaustion: No available containers for ${language}.`);

      await sleep(ACQUIRE_POLL_INTERVAL_IN_MS);
    }

    throw new Error("Server is shutting down. Cannot acquire resources.");
  }

  public async acquire(language: SUPPORTED_PROGRAMMING_LANGUAGES, replacementsLeft = MAX_ACQUIRE_REPLACEMENTS): Promise<ContainerState> {
    const container = await this.takeFreeContainer(language);

    try {
      await ContainerExec.runAndDrain(container.name, ["echo", "alive"]);
    } catch {
      logger.warn(`⚠️ Container ${container.name} failed health check. Replacing...`);
      await this.replaceContainer(container);

      if (replacementsLeft <= 0) {
        throw new Error(`Unable to acquire a healthy container for ${language} after repeated replacements.`);
      }

      return this.acquire(language, replacementsLeft - 1);
    }

    this.busyContainers.set(container.name, container);
    return container;
  }

  async release(container: ContainerState, options: ReleaseOptions = {}) {
    this.busyContainers.delete(container.name);
    container.uses += 1;

    if (options.recycle || container.uses >= MAX_USES_PER_CONTAINER) {
      if (container.uses >= MAX_USES_PER_CONTAINER) {
        logger.info(`♻️ Recycling container ${container.name} (Reached max uses)`);
      }
      await this.replaceContainer(container);
      return;
    }

    try {
      await ContainerExec.runAndDrain(container.name, ["sh", "-c", SCRUB_COMMAND]);
      this.freeContainers.get(container.language)?.push(container);
    } catch {
      logger.error(`Failed to scrub container ${container.name}. Forcing recycle.`);
      await this.replaceContainer(container);
    }
  }

  private async replaceContainer(container: ContainerState): Promise<void> {
    try {
      await dockerClient.getContainer(container.name).remove({ force: true });
    } catch {
      /* already gone / AutoRemove */
    }

    const image = POOL_CONFIG[container.language as keyof typeof POOL_CONFIG].image;
    try {
      await this.spawnContainer(container.name, container.language, image);
    } catch (error) {
      logger.error(`Failed to replace container ${container.name}`, error);
    }
  }

  public async cleanupAllContainers(markShuttingDown = false): Promise<void> {
    if (markShuttingDown) {
      this.isShuttingDown = true;
    }

    logger.info("\n🧹Sweeping up Warm Pool containers...");
    try {
      const containers = await dockerClient.listContainers({
        all: true,
        filters: { name: ["warm_"] }
      });

      await Promise.all(
        containers.map(async (summary) => {
          try {
            await dockerClient.getContainer(summary.Id).remove({ force: true });
          } catch {
            /* ignore */
          }
        })
      );

      this.freeContainers.forEach((queue) => {
        queue.length = 0;
      });
      this.busyContainers.clear();

      logger.info("🧼 Cleaned up all execution containers.");
    } catch (error) {
      logger.error("Error during cleanup:", error);
    }
  }
}

export const poolManager = WarmPoolManager.getInstance();

shutDownManager.registerCleanupTask({
  name: "DockerPoolManager",
  priority: ShutdownPriority.HIGH,
  task: async () => {
    logger.info("Initiating cleanup of all active Docker sandbox containers...");
    try {
      await poolManager.cleanupAllContainers(true);
      logger.info("Docker sandbox containers terminated successfully.");
    } catch (error) {
      logger.error("Failed to cleanup Docker containers during shutdown.", { error });
    }
  }
});
