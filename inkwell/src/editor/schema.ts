import { Schema, type MarkSpec, type NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';

const baseTableNodes = tableNodes({
  tableGroup: 'block',
  cellContent: 'block+',
  cellAttributes: {
    align: {
      default: null,
      getFromDOM(dom) {
        const align = (dom as HTMLElement).style.textAlign || dom.getAttribute('align');
        if (align === 'left' || align === 'center' || align === 'right') {
          return align;
        }
        return null;
      },
      setDOMAttr(value, attrs) {
        if (value === 'left' || value === 'center' || value === 'right') {
          attrs.style = `${attrs.style ? `${attrs.style};` : ''}text-align:${value}`;
        }
      },
    },
  },
});

const nodes: Record<string, NodeSpec> = {
  doc: {
    content: 'block+',
  },

  paragraph: {
    content: 'inline*',
    group: 'block',
    parseDOM: [{ tag: 'p' }],
    toDOM() {
      return ['p', 0];
    },
  },

  blockquote: {
    content: 'block+',
    group: 'block',
    defining: true,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM() {
      return ['blockquote', 0];
    },
  },

  horizontal_rule: {
    group: 'block',
    parseDOM: [{ tag: 'hr' }],
    toDOM() {
      return ['hr'];
    },
  },

  heading: {
    attrs: { level: { default: 1 } },
    content: 'inline*',
    group: 'block',
    defining: true,
    parseDOM: [
      { tag: 'h1', attrs: { level: 1 } },
      { tag: 'h2', attrs: { level: 2 } },
      { tag: 'h3', attrs: { level: 3 } },
      { tag: 'h4', attrs: { level: 4 } },
      { tag: 'h5', attrs: { level: 5 } },
      { tag: 'h6', attrs: { level: 6 } },
    ],
    toDOM(node) {
      return [`h${node.attrs.level}`, 0];
    },
  },

  code_block: {
    attrs: { language: { default: '' } },
    content: 'text*',
    marks: '',
    group: 'block',
    code: true,
    defining: true,
    parseDOM: [
      {
        tag: 'pre',
        preserveWhitespace: 'full',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          const codeEl = el.querySelector('code');
          const cls = codeEl?.className || el.getAttribute('data-language') || '';
          const match = cls.match(/language-([a-zA-Z0-9_+-]+)/);
          return { language: match ? match[1] : el.getAttribute('data-language') || '' };
        },
      },
    ],
    toDOM(node) {
      return [
        'pre',
        { 'data-language': node.attrs.language || '' },
        ['code', { class: node.attrs.language ? `language-${node.attrs.language}` : '' }, 0],
      ];
    },
  },

  math_block: {
    attrs: { formula: { default: '' } },
    group: 'block',
    atom: true,
    selectable: true,
    draggable: false,
    parseDOM: [
      {
        tag: 'div[data-math-block]',
        getAttrs(dom) {
          return { formula: (dom as HTMLElement).getAttribute('data-formula') || '' };
        },
      },
    ],
    toDOM(node) {
      return [
        'div',
        { 'data-math-block': 'true', 'data-formula': node.attrs.formula, class: 'ink-math-block' },
        node.attrs.formula,
      ];
    },
  },

  math_inline: {
    attrs: { formula: { default: '' } },
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    parseDOM: [
      {
        tag: 'span[data-math-inline]',
        getAttrs(dom) {
          return { formula: (dom as HTMLElement).getAttribute('data-formula') || '' };
        },
      },
    ],
    toDOM(node) {
      return [
        'span',
        { 'data-math-inline': 'true', 'data-formula': node.attrs.formula, class: 'ink-math-inline' },
        node.attrs.formula,
      ];
    },
  },

  ordered_list: {
    content: 'list_item+',
    group: 'block',
    attrs: { order: { default: 1 } },
    parseDOM: [
      {
        tag: 'ol',
        getAttrs(dom) {
          const start = (dom as HTMLElement).getAttribute('start');
          return { order: start ? Number(start) || 1 : 1 };
        },
      },
    ],
    toDOM(node) {
      return node.attrs.order === 1 ? ['ol', 0] : ['ol', { start: node.attrs.order }, 0];
    },
  },

  bullet_list: {
    content: 'list_item+',
    group: 'block',
    parseDOM: [{ tag: 'ul:not([data-task-list])' }],
    toDOM() {
      return ['ul', 0];
    },
  },

  list_item: {
    content: 'paragraph block*',
    defining: true,
    parseDOM: [{ tag: 'li:not([data-task-item])' }],
    toDOM() {
      return ['li', 0];
    },
  },

  task_list: {
    content: 'task_item+',
    group: 'block',
    parseDOM: [{ tag: 'ul[data-task-list]' }],
    toDOM() {
      return ['ul', { 'data-task-list': 'true', class: 'ink-task-list' }, 0];
    },
  },

  task_item: {
    attrs: { checked: { default: false } },
    content: 'paragraph block*',
    defining: true,
    parseDOM: [
      {
        tag: 'li[data-task-item]',
        getAttrs(dom) {
          return { checked: (dom as HTMLElement).getAttribute('data-checked') === 'true' };
        },
      },
    ],
    toDOM(node) {
      return [
        'li',
        {
          'data-task-item': 'true',
          'data-checked': node.attrs.checked ? 'true' : 'false',
          class: `ink-task-item${node.attrs.checked ? ' is-checked' : ''}`,
        },
        0,
      ];
    },
  },

  image: {
    inline: true,
    attrs: {
      src: { default: '' },
      alt: { default: '' },
      title: { default: '' },
    },
    group: 'inline',
    draggable: true,
    parseDOM: [
      {
        tag: 'img[src]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          return {
            src: el.getAttribute('src') || '',
            alt: el.getAttribute('alt') || '',
            title: el.getAttribute('title') || '',
          };
        },
      },
    ],
    toDOM(node) {
      return [
        'img',
        {
          src: node.attrs.src,
          alt: node.attrs.alt || '',
          title: node.attrs.title || '',
        },
      ];
    },
  },

  hard_break: {
    inline: true,
    group: 'inline',
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM() {
      return ['br'];
    },
  },

  text: {
    group: 'inline',
  },

  ...baseTableNodes,
};

const marks: Record<string, MarkSpec> = {
  link: {
    attrs: {
      href: { default: '' },
      title: { default: '' },
    },
    inclusive: false,
    parseDOM: [
      {
        tag: 'a[href]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          return {
            href: el.getAttribute('href') || '',
            title: el.getAttribute('data-title') || '',
          };
        },
      },
    ],
    toDOM(node) {
      const href = String(node.attrs.href || '');
      const realTitle = String(node.attrs.title || '');
      let actionHint = '按住 Ctrl + 点击在浏览器中打开';
      if (href.startsWith('#')) {
        actionHint = '按住 Ctrl + 点击跳转至文档章节';
      } else if (
        !/^(https?:|mailto:|www\.)/i.test(href) &&
        !/^(javascript:|vbscript:|data:)/i.test(href)
      ) {
        actionHint = '按住 Ctrl + 点击打开本地文件';
      }
      const tooltip = realTitle
        ? `${realTitle}\n${href}（${actionHint}）`
        : `${href}（${actionHint}）`;
      const attrs: Record<string, string> = {
        href,
        class: 'ink-link',
        rel: 'noopener noreferrer',
        draggable: 'false',
        title: tooltip,
      };
      if (realTitle) {
        attrs['data-title'] = realTitle;
      }
      return ['a', attrs, 0];
    },
  },

  strong: {
    parseDOM: [
      { tag: 'strong' },
      {
        tag: 'b',
        getAttrs: (node) => (node as HTMLElement).style.fontWeight !== 'normal' && null,
      },
    ],
    toDOM() {
      return ['strong', 0];
    },
  },

  em: {
    parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }],
    toDOM() {
      return ['em', 0];
    },
  },

  strike: {
    parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }],
    toDOM() {
      return ['del', 0];
    },
  },

  code: {
    excludes: '_',
    parseDOM: [{ tag: 'code' }],
    toDOM() {
      return ['code', { class: 'ink-inline-code' }, 0];
    },
  },
};

export const inkwellSchema = new Schema({ nodes, marks });
