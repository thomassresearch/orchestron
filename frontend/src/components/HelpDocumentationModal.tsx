import type { JSX } from "react";
import type { GuiLanguage, HelpDocId } from "../types";

import { getHelpDocument } from "../lib/documentation";
import { documentationUiCopy } from "../lib/documentationUi";
import { DocumentationModalFrame } from "./DocumentationModalFrame";
import { ArrangerHelpReader } from "./ArrangerHelpReader";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface HelpDocumentationModalProps {
  helpDocId: HelpDocId;
  guiLanguage: GuiLanguage;
  onClose: () => void;
}

export function HelpDocumentationModal({ helpDocId, guiLanguage, onClose }: HelpDocumentationModalProps): JSX.Element {
  const ui = documentationUiCopy(guiLanguage);
  const helpDocument = getHelpDocument(helpDocId, guiLanguage);

  const isArranger = helpDocId === "sequencer_clip_arranger" || helpDocId === "sequencer_multitrack_arranger";

  return (
    <DocumentationModalFrame
      ariaLabel={ui.help}
      title={helpDocument.title}
      subtitle={ui.help}
      closeLabel={ui.close}
      bodyClassName={isArranger ? "min-h-0 overflow-y-auto" : undefined}
      maxWidthClassName={isArranger ? "max-w-5xl" : undefined}
      onClose={onClose}
    >
      {isArranger
        ? <ArrangerHelpReader key={helpDocId + guiLanguage} markdown={helpDocument.markdown} topicsLabel={ui.topics} />
        : <MarkdownRenderer markdown={helpDocument.markdown} />}
    </DocumentationModalFrame>
  );
}
