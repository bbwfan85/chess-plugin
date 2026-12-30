import { ARROW_COLOR, ARROW_PREVIEW_COLOR, ENGINE_ARROW_COLOR } from '../constants';
import { sameSquare } from '../squares';
import type { Arrow, MoveSquares } from '../types';
import { SQUARE_UNITS, arrowShape } from './geometry';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = SQUARE_UNITS * 8;
const SHAFT_WIDTH = 14;

function sameArrow(a: Arrow | null, b: Arrow | null): boolean {
  return a === b || (!!a && !!b && sameSquare(a.from, b.from) && sameSquare(a.to, b.to));
}

/** Arrow layers above the pieces. User, engine and preview arrows are redrawn independently. */
export class ArrowOverlay {
  readonly el: SVGSVGElement;
  private readonly root: SVGGElement;
  private readonly userLayer: SVGGElement;
  private userArrows: readonly Arrow[] = [];
  private engineMove: MoveSquares | null = null;
  private engineEl: SVGGElement | null = null;
  private preview: Arrow | null = null;
  private previewEl: SVGGElement | null = null;

  constructor(doc: Document) {
    this.el = doc.createElementNS(SVG_NS, 'svg');
    this.el.setAttribute('class', 'chess-svg-overlay');
    this.el.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
    this.el.setAttribute('aria-hidden', 'true');
    this.root = doc.createElementNS(SVG_NS, 'g');
    this.userLayer = doc.createElementNS(SVG_NS, 'g');
    this.root.appendChild(this.userLayer);
    this.el.appendChild(this.root);
  }

  /** Arrows are always drawn for the unflipped board; flipping is a half turn of the whole layer. */
  setFlipped(flipped: boolean): void {
    if (flipped) this.root.setAttribute('transform', `rotate(180 ${SIZE / 2} ${SIZE / 2})`);
    else this.root.removeAttribute('transform');
  }

  setUserArrows(arrows: readonly Arrow[]): void {
    const previous = this.userArrows;
    this.userArrows = arrows;
    if (previous.length === arrows.length && arrows.every((arrow, i) => sameArrow(arrow, previous[i]))) return;
    while (this.userLayer.firstChild) this.userLayer.firstChild.remove();
    for (const arrow of arrows) {
      const el = this.createArrow(arrow, ARROW_COLOR);
      if (el) this.userLayer.appendChild(el);
    }
  }

  setEngineMove(move: MoveSquares | null): void {
    if (sameArrow(this.engineMove, move)) return;
    this.engineMove = move;
    this.engineEl?.remove();
    this.engineEl = move ? this.createArrow(move, ENGINE_ARROW_COLOR) : null;
    if (!this.engineEl) return;
    this.engineEl.setAttribute('class', 'chess-engine-arrow');
    this.root.insertBefore(this.engineEl, this.previewEl);
  }

  setPreview(arrow: Arrow | null): void {
    if (sameArrow(this.preview, arrow)) return;
    this.preview = arrow;
    this.previewEl?.remove();
    this.previewEl = arrow ? this.createArrow(arrow, ARROW_PREVIEW_COLOR) : null;
    if (this.previewEl) this.root.appendChild(this.previewEl);
  }

  // Heads are plain polygons because SVG markers render incorrectly in some mobile web views.
  private createArrow(arrow: Arrow, color: string): SVGGElement | null {
    const shape = arrowShape(arrow.from, arrow.to);
    if (!shape) return null;
    const doc = this.el.ownerDocument;
    const group = doc.createElementNS(SVG_NS, 'g');

    const shaft = doc.createElementNS(SVG_NS, 'line');
    shaft.setAttribute('x1', String(shape.start[0]));
    shaft.setAttribute('y1', String(shape.start[1]));
    shaft.setAttribute('x2', String(shape.neck[0]));
    shaft.setAttribute('y2', String(shape.neck[1]));
    shaft.setAttribute('stroke', color);
    shaft.setAttribute('stroke-width', String(SHAFT_WIDTH));
    shaft.setAttribute('stroke-linecap', 'round');

    const head = doc.createElementNS(SVG_NS, 'polygon');
    head.setAttribute('points', shape.head.map((point) => point.join(',')).join(' '));
    head.setAttribute('fill', color);

    group.append(shaft, head);
    return group;
  }
}
