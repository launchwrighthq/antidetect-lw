// The read of the reCAPTCHA image grid in the isolated world of the bframe
// (captcha puzzle mode spec 2.4, D4, D5). Every selector of the grid page sits
// in this file. The names come from the grid page as it was before 2026-12-14,
// and live run L1 confirms them. The script reads boxes, classes, text and the
// picture address and size only: it sends no request and reads no pixel.
// The table class rc-imageselect-table-CR names C columns and R rows.

export const GRID_READ_SCRIPT = `(() => {
  const visible = (node) => {
    if (node === null) return false;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  };
  const boxOf = (node) => {
    const rect = node.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  };
  const text = (node) => (node === null ? "" : (node.textContent || "").replace(/\\s+/g, " ").trim());
  const table = document.querySelector("table.rc-imageselect-table-33, table.rc-imageselect-table-44, table.rc-imageselect-table-42");
  const shown = visible(table);
  const block = Array.from(document.querySelectorAll(".rc-doscaptcha-header, .rc-doscaptcha-header-text, .rc-doscaptcha-body")).some(visible);
  const blocked = block || (!shown && /Try again later/i.test(text(document.body)));
  const size = shown ? /rc-imageselect-table-(\\d)(\\d)/.exec(table.className) : null;
  const tiles = shown
    ? Array.from(table.querySelectorAll("td.rc-imageselect-tile")).map((cell) => {
        const image = cell.querySelector("img");
        const src = image === null ? "" : image.currentSrc || image.getAttribute("src") || "";
        const loaded = image !== null && image.complete && image.naturalWidth > 0 && !cell.classList.contains("rc-imageselect-dynamic-selected");
        const natural = image === null ? { width: 0, height: 0 } : { width: image.naturalWidth, height: image.naturalHeight };
        return { box: boxOf(cell), src, selected: cell.classList.contains("rc-imageselect-tileselected"), loaded, natural };
      })
    : [];
  const verify = document.querySelector("#recaptcha-verify-button");
  const reload = document.querySelector("#recaptcha-reload-button");
  const errorLines = ["rc-imageselect-error-select-more", "rc-imageselect-error-dynamic-more", "rc-imageselect-error-select-something", "rc-imageselect-incorrect-response"];
  return {
    blocked,
    columns: size === null ? 0 : Number(size[1]),
    rows: size === null ? 0 : Number(size[2]),
    table: shown ? boxOf(table) : null,
    tiles,
    prompt: text(document.querySelector(".rc-imageselect-desc-wrapper")),
    verify: visible(verify) ? { box: boxOf(verify), label: text(verify) } : null,
    reload: visible(reload) ? boxOf(reload) : null,
    errors: errorLines.filter((name) => Array.from(document.getElementsByClassName(name)).some(visible)),
  };
})()`;
