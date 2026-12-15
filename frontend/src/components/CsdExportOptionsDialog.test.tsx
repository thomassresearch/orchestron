// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CsdExportOptionsDialog } from "./CsdExportOptionsDialog";

afterEach(cleanup);

it.each(["english", "german", "french", "spanish"] as const)("opens at 1 CC and exports the selected accuracy in %s", guiLanguage => {
  const onClose = vi.fn();
  render(<CsdExportOptionsDialog showCurveAccuracy guiLanguage={guiLanguage} onClose={onClose} />);
  const slider = screen.getByRole("slider") as HTMLInputElement;
  expect(slider.value).toBe("1");
  expect(slider.min).toBe("1");
  expect(slider.max).toBe("10");
  expect(slider.step).toBe("1");
  expect(document.activeElement).toBe(slider);
  fireEvent.change(slider, { target: { value: "10" } });
  const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
  expect(checkbox.checked).toBe(true);
  fireEvent.click(checkbox);
  fireEvent.click(screen.getAllByRole("button")[1]);
  expect(onClose).toHaveBeenCalledWith({ controllerCurveTolerance: 10, samplesInSubfolder: false });
});
