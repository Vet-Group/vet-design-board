import { useState, type ComponentProps, type RefObject } from 'react'
import { Dialog, DialogBody, DialogContent } from '@vet/ui'
import { StepFrame } from '../design-task-dialogs'
import type { Step } from './actions'
import { StepView } from './step-view'

/** The steps that show the work beside what they ask. */
const WIDE = new Set<Step>(['decide', 'submit', 'edit'])
/** The large view of a picture lies outside the dialog, and has an Escape of its own. */
const elsewhere = (target: EventTarget | null) => target instanceof Element && target.closest('.yarl__portal') !== null

/** One step in a dialog over the task page, under the step's own title. `writtenRef`: set once anything in it was changed. */
export function StepDialog({ about, writtenRef, ...props }: ComponentProps<typeof StepView> & { about: string; writtenRef: RefObject<boolean> }) {
  const [title, setTitle] = useState('')
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : props.onBack())}>
      <DialogContent
        title={title}
        description={about}
        size={WIDE.has(props.step) ? 'wide' : 'normal'}
        onChange={() => {
          writtenRef.current = true
        }}
        onEscapeKeyDown={(event) => (elsewhere(event.target) ? event.preventDefault() : undefined)}
        // A stray click beside the dialog must not drop what was typed in it.
        onInteractOutside={(event) => (writtenRef.current || elsewhere(event.target) ? event.preventDefault() : undefined)}
        // Opened from the "Việc khác" menu, the step cannot take the focus itself: the closing menu still holds it.
        onOpenAutoFocus={(event) => {
          const field = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('section :is(input, select, textarea, button)')
          if (!field) return
          event.preventDefault()
          field.focus()
        }}
        // `useTaskActions` gives the focus back to the button of the step.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogBody>
          <StepFrame value={setTitle}>
            <StepView {...props} />
          </StepFrame>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
