import type { Resizer, ResizerOptions } from './api';
import { createFrameTask, listen } from './dom';

interface Drag {
  readonly pointerId: number;
  readonly origin: number;
  readonly startSize: number;
  readonly body: HTMLElement;
  readonly previousCursor: string;
  size: number;
}

export function createResizer(parent: HTMLElement, options: ResizerOptions): Resizer {
  const { axis, range } = options;
  const el = parent.createDiv({ cls: options.cls });
  let drag: Drag | null = null;

  const frame = createFrameTask(el, () => {
    if (drag) options.onResize(drag.size);
  });
  const coordinate = (event: PointerEvent): number => (axis === 'x' ? event.clientX : event.clientY);

  const release = (ended: Drag): void => {
    drag = null;
    ended.body.style.cursor = ended.previousCursor;
    el.classList.remove('chess-resizing');
  };

  const finish = (): void => {
    if (!drag) return;
    frame.flush();
    const ended = drag;
    release(ended);
    if (ended.size !== ended.startSize) options.onCommit(ended.size);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary) return;
    finish();
    el.setPointerCapture(event.pointerId);
    const { body } = el.ownerDocument;
    const startSize = options.getSize();
    drag = {
      pointerId: event.pointerId,
      origin: coordinate(event),
      startSize,
      body,
      previousCursor: body.style.cursor,
      size: startSize,
    };
    body.style.cursor = axis === 'x' ? 'ew-resize' : 'ns-resize';
    el.classList.add('chess-resizing');
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const wanted = Math.round(drag.startSize + coordinate(event) - drag.origin);
    const size = Math.min(range.max, Math.max(range.min, wanted));
    if (size === drag.size) return;
    drag.size = size;
    frame.schedule();
  };

  const onPointerEnd = (event: PointerEvent): void => {
    if (event.pointerId === drag?.pointerId) finish();
  };

  const removers = [
    listen(el, 'pointerdown', onPointerDown),
    listen(el, 'pointermove', onPointerMove),
    listen(el, 'pointerup', onPointerEnd),
    listen(el, 'pointercancel', onPointerEnd),
    listen(el, 'lostpointercapture', onPointerEnd),
    // Cancelling mousedown, unlike pointerdown, reliably prevents text selection and focus loss.
    listen(el, 'mousedown', (event) => event.preventDefault()),
  ];

  return {
    el,
    destroy() {
      frame.cancel();
      if (drag) release(drag);
      for (const remove of removers) remove();
      el.remove();
    },
  };
}
