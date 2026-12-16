// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { useBranchPinStore } from "@multica/core/projects/branch-pin-store";
import { renderWithI18n } from "../test/i18n";
import { TargetMenu } from "./local-branch-target";

describe("TargetMenu", () => {
  beforeEach(() => {
    useBranchPinStore.setState({ byScope: {} });
  });

  it("pins main and release branches to the top by default ahead of other branches", async () => {
    const onSelect = vi.fn();
    renderWithI18n(
      <TargetMenu
        scopeKey="/repo/flora"
        targets={["agent/mika/g-8", "backup/main-pre-merge", "release/v2", "cindy/noether", "main", "release"]}
        selected="main"
        onSelect={onSelect}
        disabled={false}
        label="Merged into main"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Merged into main" }));

    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem").map((el) => el.textContent);
    expect(items).toEqual([
      "main",
      "release",
      "release/v2",
      "agent/mika/g-8",
      "backup/main-pre-merge",
      "cindy/noether",
    ]);
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
  });

  it("pins and unpins branches in place without selecting or closing the popover", async () => {
    const onSelect = vi.fn();
    renderWithI18n(
      <TargetMenu
        scopeKey="/repo/flora"
        targets={["agent/mika/g-8", "cindy/noether", "main", "release"]}
        selected="main"
        onSelect={onSelect}
        disabled={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Select merge target" }));
    const menu = await screen.findByRole("menu");

    // Pin an ordinary branch — moves to the very top, menu stays open, onSelect is not called.
    const agentRow = within(menu).getByRole("menuitem", { name: "agent/mika/g-8" }).parentElement!;
    fireEvent.click(within(agentRow).getByRole("button", { name: "Pin branch" }));

    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(within(menu).getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "agent/mika/g-8",
      "main",
      "release",
      "cindy/noether",
    ]);

    // Unpin a default-pinned branch — moves out of pinned section.
    const releaseRow = within(menu).getByRole("menuitem", { name: "release" }).parentElement!;
    fireEvent.click(within(releaseRow).getByRole("button", { name: "Unpin branch" }));

    expect(within(menu).getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "agent/mika/g-8",
      "main",
      "cindy/noether",
      "release",
    ]);

    // Selecting a branch calls onSelect and closes the popover.
    fireEvent.click(within(menu).getByRole("menuitem", { name: "release" }));
    expect(onSelect).toHaveBeenCalledWith("release");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
