/* @vitest-environment jsdom */

import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { renderPlaceSelect } from "./place-picker.ts";

describe("Where picker", () => {
  it("groups usable places from server-owned trust and session-host facts", () => {
    const container = document.createElement("div");
    render(
      renderPlaceSelect({
        browseAvailable: true,
        folder: "",
        workspace: "/workspace",
        sessions: [],
        execNodes: [
          {
            nodeId: "macbook",
            displayName: "MacBook",
            connected: true,
            canExec: true,
            canBrowse: true,
          },
          {
            nodeId: "offline",
            displayName: "Offline Mac",
            connected: false,
            canExec: false,
            canBrowse: false,
          },
        ],
        environments: [
          { id: "gateway", type: "local", trust: "persistent", sessionHost: true },
          {
            id: "node:macbook",
            type: "node",
            trust: "persistent",
            sessionHost: false,
          },
          {
            id: "node:offline",
            type: "node",
            trust: "persistent",
            sessionHost: false,
          },
        ],
        gatewayName: "Studio",
        cloudProfiles: [
          { id: "aws", providerId: "crabbox", trust: "disposable", sessionHost: true },
          { id: "local", providerId: "ssh", trust: "persistent", sessionHost: true },
        ],
        cloudProfileId: "",
        execNode: "",
        syncFolder: "/workspace",
        worktree: false,
        worktreeVisible: false,
        worktreeAvailable: true,
        branches: null,
        branchesLoading: false,
        baseRef: "",
        worktreeName: "",
        submitting: false,
        pendingCloud: false,
        showDestinations: true,
        popoverOpen: true,
        popoverHiding: false,
        browserTarget: null,
        browserListing: null,
        browserLoading: false,
        browserError: null,
        browserPathDraft: "",
        usableBrowserPath: null,
        onGuardTransition: vi.fn(),
        onPopoverShow: vi.fn(),
        onPopoverHide: vi.fn(),
        onPopoverAfterHide: vi.fn(),
        onSelectExecNode: vi.fn(),
        onSelectCloudProfile: vi.fn(),
        onApplyFolder: vi.fn(),
        onBrowse: vi.fn(),
        onBrowserPathDraftChange: vi.fn(),
        onBrowserNavigate: vi.fn(),
        onBrowserBack: vi.fn(),
        onClose: vi.fn(),
        onToggleWorktree: vi.fn(),
        onBaseRefInput: vi.fn(),
        onWorktreeNameInput: vi.fn(),
      }),
      container,
    );

    const titles = [...container.querySelectorAll(".new-session-page__menu-title")].map((element) =>
      element.textContent?.trim(),
    );
    expect(titles).toEqual(["Folder", "This gateway", "Your devices", "Cloud"]);
    expect(container.querySelector('[data-value="node:macbook"]')).not.toBeNull();
    expect(container.querySelector('[data-value="node:offline"]')).toBeNull();
    expect(container.querySelector('[data-value="cloud:aws"]')).not.toBeNull();
    expect(container.querySelector('[data-value="cloud:local"]')).toBeNull();
    expect(container.textContent).not.toMatch(/persistent|disposable/u);

    const gateway = container.querySelector('[data-value="gateway"]');
    expect(gateway?.lastElementChild?.classList.contains("session-menu__check")).toBe(true);
  });
});
