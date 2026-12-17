// Tiny XML well-formedness check for tests (no dependencies): balanced tags,
// quoted attributes, valid entities, a single root element.
const BAD_ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;

export function assertWellFormed(xml) {
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
  let i = 0;
  const prolog = /^<\?xml[^?]*\?>\s*/.exec(xml);
  if (prolog) i = prolog[0].length;
  const stack = [];
  let roots = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    const text = xml.slice(i, lt === -1 ? xml.length : lt);
    if (BAD_ENTITY.test(text)) throw new Error(`bad entity in text near offset ${i}`);
    if (!stack.length && text.trim()) throw new Error(`text outside the root element near offset ${i}`);
    if (lt === -1) break;
    tagRe.lastIndex = lt;
    const m = tagRe.exec(xml);
    if (!m) throw new Error(`malformed tag at ${lt}: ${xml.slice(lt, lt + 60)}`);
    const [, close, name, attrs, self] = m;
    if (BAD_ENTITY.test(attrs)) throw new Error(`bad entity in attributes of <${name}>`);
    const names = [...attrs.matchAll(/([A-Za-z_][\w:.-]*)\s*=/g)].map((x) => x[1]);
    if (new Set(names).size !== names.length) throw new Error(`duplicate attribute in <${name}>`);
    if (close) {
      const top = stack.pop();
      if (top !== name) throw new Error(`</${name}> closes <${top}>`);
    } else {
      if (!stack.length) roots++;
      if (!self) stack.push(name);
    }
    i = tagRe.lastIndex;
  }
  if (stack.length) throw new Error(`unclosed <${stack.at(-1)}>`);
  if (roots !== 1) throw new Error(`expected one root element, got ${roots}`);
  return true;
}
