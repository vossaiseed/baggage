import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * `toast()` caches the `#toast-root` element it found. Every app shell replaces
 * `document.body` when it swaps between a bare screen (login) and the app shell, which detaches
 * the previous root — so a cached one has to be re-looked-up, or every toast after the first
 * body swap is appended to a node nobody can see and the user gets silence instead of feedback.
 *
 * The suite runs in node, so this stands up the smallest DOM `toast()` touches.
 */

/** A node just real enough: children, textContent, className, and `isConnected`. */
function makeNode(id = '') {
  return {
    id,
    className: '',
    textContent: '',
    children: /** @type {object[]} */ ([]),
    attrs: /** @type {Record<string, string>} */ ({}),
    isConnected: true,
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(child) { this.children.push(child); return child; },
    remove() { this.isConnected = false; },
  };
}

let root;
let toast;

beforeEach(async () => {
  vi.resetModules(); // toast() keeps its cache in module scope
  root = makeNode('toast-root');
  globalThis.document = {
    getElementById: (id) => (id === 'toast-root' ? root : null),
    createElement: () => makeNode(),
  };
  ({ toast } = await import('../../shared/ui/format.js'));
});

afterEach(() => { delete globalThis.document; vi.useRealTimers(); });

describe('toast', () => {
  it('appends one message to the toast root, carrying its type and a live-region role', () => {
    toast('Truck on its way to 1 building(s).', 'success');
    expect(root.children).toHaveLength(1);
    expect(root.children[0].textContent).toBe('Truck on its way to 1 building(s).');
    expect(root.children[0].className).toBe('toast toast-success');
    expect(root.children[0].attrs).toMatchObject({ role: 'status', 'aria-live': 'polite' });
  });

  it('follows the toast root across a shell swap instead of going silent', () => {
    toast('first', 'info');
    expect(root.children).toHaveLength(1);

    // The shell replaces document.body: the old root is detached, a new one takes its place.
    root.isConnected = false;
    const replaced = makeNode('toast-root');
    document.getElementById = (id) => (id === 'toast-root' ? replaced : null);

    toast('after the swap', 'error');
    expect(replaced.children).toHaveLength(1);
    expect(replaced.children[0].textContent).toBe('after the swap');
    expect(root.children).toHaveLength(1); // nothing was appended to the detached node
  });

  it('does nothing at all when the page has no toast root', () => {
    document.getElementById = () => null;
    expect(() => toast('nowhere to go')).not.toThrow();
  });

  it('removes a message after its 4 s life', () => {
    vi.useFakeTimers();
    toast('temporary');
    const el = root.children[0];
    expect(el.isConnected).toBe(true);
    vi.advanceTimersByTime(4000);
    expect(el.isConnected).toBe(false);
  });
});
