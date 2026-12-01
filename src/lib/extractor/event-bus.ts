import { EventEmitter } from "node:events";
import type { StreamPayload } from "./types";

interface JobRuntimeRegistry {
  emitters: Map<string, EventEmitter>;
  abortControllers: Map<string, AbortController>;
}

const globalForRuntime = globalThis as typeof globalThis & {
  __siteForgeRuntimeRegistry?: JobRuntimeRegistry;
};

function getRegistry(): JobRuntimeRegistry {
  if (!globalForRuntime.__siteForgeRuntimeRegistry) {
    globalForRuntime.__siteForgeRuntimeRegistry = {
      emitters: new Map<string, EventEmitter>(),
      abortControllers: new Map<string, AbortController>(),
    };
  }
  return globalForRuntime.__siteForgeRuntimeRegistry;
}

export function getJobEmitter(jobId: string): EventEmitter {
  const reg = getRegistry();
  let emitter = reg.emitters.get(jobId);
  if (!emitter) {
    emitter = new EventEmitter();
    emitter.setMaxListeners(50);
    reg.emitters.set(jobId, emitter);
  }
  return emitter;
}

export function emitJobEvent(jobId: string, payload: StreamPayload): void {
  const emitter = getJobEmitter(jobId);
  emitter.emit("event", payload);
}

export function cleanupJobEmitter(jobId: string): void {
  const reg = getRegistry();
  const emitter = reg.emitters.get(jobId);
  if (emitter) {
    emitter.removeAllListeners();
    reg.emitters.delete(jobId);
  }
  reg.abortControllers.delete(jobId);
}

export function registerJobAbortController(jobId: string): AbortController {
  const reg = getRegistry();
  const controller = new AbortController();
  reg.abortControllers.set(jobId, controller);
  return controller;
}

export function cancelJobSignal(jobId: string): boolean {
  const reg = getRegistry();
  const controller = reg.abortControllers.get(jobId);
  if (controller) {
    controller.abort(new Error("Cancelled by user"));
    return true;
  }
  return false;
}

export function getJobAbortSignal(jobId: string): AbortSignal | undefined {
  return getRegistry().abortControllers.get(jobId)?.signal;
}
