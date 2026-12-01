// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { confirmDelete } from "./confirmDelete";

vi.unmock("./confirmDelete");

it("shows a localized in-app choice and only runs the confirmed action", () => {
  const previous = useAppStore.getState().guiLanguage;
  useAppStore.setState({guiLanguage: "german"});
  const apply = vi.fn();
  const open = () => act(() => confirmDelete("Spur entfernen", "Bass", apply));
  try {
    open();
    const dialog = () => screen.getByRole("dialog", {name: "Spur entfernen · Bass?"});
    fireEvent.click(within(dialog()).getByRole("button", {name: "Abbrechen"}));
    expect(apply).not.toHaveBeenCalled();
    open();
    fireEvent.click(within(dialog()).getByRole("button", {name: "Spur entfernen"}));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  } finally {
    useAppStore.setState({guiLanguage: previous});
  }
});
