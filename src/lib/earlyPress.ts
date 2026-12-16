/**
 * Tim 2026-12-16: a button pressed before the page's own code has arrived (slow phone) gave a white page: the browser
 * posts the form the old way, and Next (cacheComponents) answers such a post without the page's shell.
 * So a server-action form pressed too early is held, shown as pressed (globals.css [data-early]), and sent by itself once
 * React has taken the form over. Runs as a plain inline script in the root layout; it must not need any other code.
 */
export function holdEarlyPress(doc: Document) {
  const ready = (form: Element) => Object.keys(form).some((k) => k.startsWith("__reactProps$"));
  const held = new WeakSet<Element>();
  doc.addEventListener(
    "submit",
    (e) => {
      const form = e.target as HTMLFormElement;
      // only forms that run on the server (React writes these hidden fields); once React has it, nothing to do here
      if (ready(form) || !form.querySelector('[name^="$ACTION"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (held.has(form)) return; // pressed again: once is enough
      held.add(form);
      const button = (e as SubmitEvent).submitter;
      (button ?? form).setAttribute("data-early", "");
      const wait = setInterval(() => {
        if (form.isConnected && !ready(form)) return;
        clearInterval(wait);
        held.delete(form);
        (button ?? form).removeAttribute("data-early");
        if (form.isConnected) form.requestSubmit(button);
      }, 50);
    },
    true,
  );
}
