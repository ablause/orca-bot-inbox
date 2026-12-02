// Markdown as the panel draws it: the bot's own text, in an item's card or in its chat.
import { html } from '../vendor/preact.mjs'
import { parseMarkdown, type Inline } from './markdown'

export function InlineText({ parts }: { parts: Inline[] }) {
  return parts.map((part) =>
    part.kind === 'strong'
      ? html`<strong>${part.text}</strong>`
      : part.kind === 'em'
        ? html`<em>${part.text}</em>`
        : part.kind === 'code'
          ? html`<code>${part.text}</code>`
          : part.text
  )
}

export function Markdown({ source }: { source: string }) {
  return html`<div class="md">
    ${parseMarkdown(source).map((block) => {
      switch (block.kind) {
        case 'heading':
          return html`<p class=${`md-h md-h${Math.min(block.level, 3)}`}><${InlineText} parts=${block.inline} /></p>`
        case 'paragraph':
          return html`<p><${InlineText} parts=${block.inline} /></p>`
        case 'quote':
          return html`<blockquote><${InlineText} parts=${block.inline} /></blockquote>`
        case 'code':
          return html`<pre><code>${block.text}</code></pre>`
        case 'rule':
          return html`<hr />`
        case 'list':
          return block.ordered
            ? html`<ol>
                ${block.items.map((parts) => html`<li><${InlineText} parts=${parts} /></li>`)}
              </ol>`
            : html`<ul>
                ${block.items.map((parts) => html`<li><${InlineText} parts=${parts} /></li>`)}
              </ul>`
      }
    })}
  </div>`
}
