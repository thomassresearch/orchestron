import { useId, useState, type KeyboardEvent } from "react";
import { MarkdownRenderer } from "./MarkdownRenderer";
import "./ArrangerHelpReader.css";

interface Props {
  markdown: string;
  topicsLabel: string;
}

// Arranger guides use level-two headings for topics and level-three headings within them.
export function ArrangerHelpReader({ markdown, topicsLabel }: Props) {
  const topics = markdown.split(/^## /m).slice(1).map(section => {
    const endOfTitle = section.indexOf("\n");
    return { title: section.slice(0, endOfTitle), body: section.slice(endOfTitle).trim() };
  });
  const [active, setActive] = useState(0);
  const id = useId();
  const topic = topics[active];
  const tabId = (index: number) => `${id}-tab-${index}`;

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowDown": next = (index + 1) % topics.length; break;
      case "ArrowUp": next = (index + topics.length - 1) % topics.length; break;
      case "Home": next = 0; break;
      case "End": next = topics.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setActive(next);
    document.getElementById(tabId(next))?.focus();
  }

  return (
    <div className="arranger-help">
      <div className="arranger-help-index">
        <label className="arranger-help-label" htmlFor={`${id}-select`}>{topicsLabel}</label>
        <select id={`${id}-select`} className="arranger-help-select" value={active}
          onChange={event => setActive(Number(event.target.value))}>
          {topics.map(({ title }, index) => <option key={title} value={index}>{title}</option>)}
        </select>
        <div className="arranger-help-tabs" role="tablist" aria-label={topicsLabel} aria-orientation="vertical">
          {topics.map(({ title }, index) => (
            <button type="button" role="tab" id={tabId(index)} key={title}
              aria-selected={active === index} aria-controls={`${id}-panel`} tabIndex={active === index ? 0 : -1}
              onClick={() => setActive(index)} onKeyDown={event => navigate(event, index)}>
              {title}
            </button>
          ))}
        </div>
      </div>
      <section key={active} id={`${id}-panel`} role="tabpanel" tabIndex={0}
        aria-labelledby={`${id}-heading`} className="arranger-help-page">
        <h3 id={`${id}-heading`}>{topic.title}</h3>
        <MarkdownRenderer markdown={topic.body} headingTag="h4" />
      </section>
    </div>
  );
}
