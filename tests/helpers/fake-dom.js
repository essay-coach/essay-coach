// Minimal DOM stand-in for node tests: just enough for dom.js, view.js, panels.js and controller.js.
// The app has no dependencies, so there is no jsdom here.

export class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.className = '';
    this.text = '';
  }

  set id(value) {
    this.elementId = value;
    this.ownerDocument.byId.set(value, this);
  }

  get id() { return this.elementId ?? ''; }

  append(...nodes) { this.children.push(...nodes); }

  prepend(...nodes) { this.children.unshift(...nodes); }

  replaceChildren(...nodes) {
    this.children = [...nodes];
    this.text = '';
  }

  remove() { this.removed = true; }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  getAttribute(name) { return this.attributes[name] ?? null; }

  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }

  async fire(type) {
    for (const listener of this.listeners[type] ?? []) await listener({ target: this, preventDefault() {} });
  }

  // Like a browser, a disabled control ignores clicks.
  async click() {
    if (!this.disabled) await this.fire('click');
  }

  focus() { this.ownerDocument.activeElement = this; }

  get textContent() {
    return this.text + this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }

  set textContent(value) {
    this.children = [];
    this.text = String(value);
  }

  all(test) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (typeof child === 'string') continue;
        if (test(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  tag(name) { return this.all((el) => el.tagName === name.toUpperCase()); }

  button(label) { return this.all((el) => el.tagName === 'BUTTON' && el.textContent === label)[0]; }
}

// Installs globalThis.document. getElementById creates the element on first use, like the static
// elements of index.html (tests/controller.test.js checks that those ids really are in index.html).
export function installFakeDom() {
  const doc = {
    byId: new Map(),
    activeElement: null,
    createElement: (tag) => new FakeElement(tag, doc),
    getElementById(id) {
      if (!doc.byId.has(id)) doc.createElement('div').id = id;
      return doc.byId.get(id);
    },
  };
  globalThis.document = doc;
  return doc;
}
