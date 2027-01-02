import { Button } from '../../shared/components/ui/index.js'

export default function ConversationPagination({ page, hasNext, disabled, onPrevious, onNext }) {
  if (page === 1 && !hasNext) return null
  return <nav aria-label="Conversation pages" className="flex flex-wrap items-center gap-2">
    <Button variant="outline" onClick={onPrevious} disabled={disabled || page === 1}>Previous conversations</Button>
    <span>Page {page}</span>
    <Button variant="outline" onClick={onNext} disabled={disabled || !hasNext}>Next conversations</Button>
  </nav>
}
