import {
  PROJECTS_LIST_DEFAULT_LIMIT,
  type ProjectSummary,
  validateProjectsListParams,
} from "../../../packages/gateway-protocol/src/index.js";
import { managedWorktrees, type ManagedWorktreeService } from "../../agents/worktrees/service.js";
import { loadCombinedSessionStoreForGateway } from "../session-utils.js";
import { respondInvalidParams, respondUnavailableOnThrow } from "./nodes.helpers.js";
import type { GatewayRequestHandlers } from "./types.js";

type ProjectWorktreeService = Pick<ManagedWorktreeService, "list" | "resolveRepositoryIdentity">;

type ProjectCandidate = {
  checkoutPath: string;
  fingerprint: string;
  lastUsedAt: number;
  originUrl?: string;
};

function checkoutName(checkoutPath: string): string {
  const trimmed = checkoutPath.replace(/[\\/]+$/u, "");
  return trimmed.split(/[\\/]/u).at(-1) || trimmed;
}

function projectCandidatesToSummaries(
  candidates: readonly ProjectCandidate[],
  limit: number,
): ProjectSummary[] {
  const groups = new Map<
    string,
    {
      checkouts: Map<string, { path: string; lastUsedAt: number }>;
      lastUsedAt: number;
      name: string;
      nameUsedAt: number;
      originUrl?: string;
    }
  >();
  for (const candidate of candidates) {
    const group = groups.get(candidate.fingerprint) ?? {
      checkouts: new Map(),
      lastUsedAt: candidate.lastUsedAt,
      name: checkoutName(candidate.checkoutPath),
      nameUsedAt: candidate.lastUsedAt,
    };
    const checkout = group.checkouts.get(candidate.checkoutPath);
    if (!checkout || candidate.lastUsedAt > checkout.lastUsedAt) {
      group.checkouts.set(candidate.checkoutPath, {
        path: candidate.checkoutPath,
        lastUsedAt: candidate.lastUsedAt,
      });
    }
    group.lastUsedAt = Math.max(group.lastUsedAt, candidate.lastUsedAt);
    if (candidate.lastUsedAt > group.nameUsedAt) {
      group.name = checkoutName(candidate.checkoutPath);
      group.nameUsedAt = candidate.lastUsedAt;
    }
    if (!group.originUrl && candidate.originUrl) {
      group.originUrl = candidate.originUrl;
    }
    groups.set(candidate.fingerprint, group);
  }
  return [...groups.values()]
    .toSorted(
      (left, right) => right.lastUsedAt - left.lastUsedAt || left.name.localeCompare(right.name),
    )
    .slice(0, limit)
    .map((group) => ({
      name: group.name,
      ...(group.originUrl ? { originUrl: group.originUrl } : {}),
      checkouts: [...group.checkouts.values()]
        .toSorted(
          (left, right) =>
            right.lastUsedAt - left.lastUsedAt || left.path.localeCompare(right.path),
        )
        .map((checkout) => ({ runnerId: "gateway", path: checkout.path })),
      lastUsedAt: group.lastUsedAt,
    }));
}

async function listProjects(
  service: ProjectWorktreeService,
  context: Parameters<GatewayRequestHandlers["projects.list"]>[0]["context"],
  limit: number,
): Promise<ProjectSummary[]> {
  const { store } = loadCombinedSessionStoreForGateway(context.getRuntimeConfig(), {
    projection: "list",
  });
  const candidates: ProjectCandidate[] = [];
  const identities = new Map<
    string,
    ReturnType<ProjectWorktreeService["resolveRepositoryIdentity"]>
  >();
  const resolveIdentity = (checkoutPath: string) => {
    const existing = identities.get(checkoutPath);
    if (existing) {
      return existing;
    }
    const identity = service.resolveRepositoryIdentity(checkoutPath);
    identities.set(checkoutPath, identity);
    return identity;
  };

  for (const entry of Object.values(store).toSorted((a, b) => b.updatedAt - a.updatedAt)) {
    const checkoutPath = entry.execCwd?.trim();
    if (!checkoutPath || entry.execNode?.trim()) {
      continue;
    }
    try {
      const identity = await resolveIdentity(checkoutPath);
      candidates.push({
        checkoutPath: identity.checkoutRoot,
        fingerprint: identity.fingerprint,
        lastUsedAt: entry.updatedAt,
        ...(identity.originUrl ? { originUrl: identity.originUrl } : {}),
      });
    } catch {
      // Plain folders remain available through the existing folder picker.
    }
  }

  for (const worktree of await service.list()) {
    if (worktree.removedAt !== undefined) {
      continue;
    }
    let originUrl: string | undefined;
    let checkoutPath = worktree.repoRoot;
    try {
      const identity = await resolveIdentity(worktree.repoRoot);
      checkoutPath = identity.repoRoot;
      originUrl = identity.originUrl || undefined;
    } catch {
      // The registry fingerprint remains authoritative if its source checkout is unavailable.
    }
    candidates.push({
      checkoutPath,
      fingerprint: worktree.repoFingerprint,
      lastUsedAt: worktree.lastActiveAt,
      ...(originUrl ? { originUrl } : {}),
    });
  }

  // M5: merge operator-enabled device checkout advertisements at this seam.
  return projectCandidatesToSummaries(candidates, limit);
}

export function createProjectsHandlers(service: ProjectWorktreeService): GatewayRequestHandlers {
  return {
    "projects.list": async ({ params, respond, context }) => {
      if (!validateProjectsListParams(params)) {
        return respondInvalidParams({
          respond,
          method: "projects.list",
          validator: validateProjectsListParams,
        });
      }
      await respondUnavailableOnThrow(respond, async () => {
        const projects = await listProjects(
          service,
          context,
          params.limit ?? PROJECTS_LIST_DEFAULT_LIMIT,
        );
        respond(true, { projects }, undefined);
      });
    },
  };
}

export const projectsHandlers = createProjectsHandlers(managedWorktrees);
