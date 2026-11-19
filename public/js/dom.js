// Small DOM helpers. The app has no framework and no build step.

export const $ = (id) => document.getElementById(id);

// h('button', {class: 'secondary', onclick: fn, 'aria-describedby': id}, 'Text', childNode)
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key.startsWith('aria-') || key.startsWith('data-') || key === 'role' || key === 'for') el.setAttribute(key, String(value));
    else el[key] = value;
  }
  el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}
