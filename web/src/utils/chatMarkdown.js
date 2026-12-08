import { marked } from 'marked'
import DOMPurify from 'dompurify'

// 禁止模型注入图片、交互控件和任意 HTML 属性。原始 Markdown 仍用于后续对话。
export function renderChatMarkdown(source) {
  const html = marked.parse(source || '', { gfm: true, breaks: true, async: false })
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'del', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a'],
    ALLOWED_ATTR: ['href', 'title', 'start'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#)/i,
  })
}
