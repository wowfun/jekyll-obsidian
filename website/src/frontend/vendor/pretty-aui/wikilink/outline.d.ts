import { type Destroyable } from "../core/dom.js";
export interface HeadingOutlineOptions {
    root?: Document | HTMLElement;
    links?: readonly HTMLAnchorElement[];
    linkSelector?: string;
    rootMargin?: string;
    onActiveChange?: (headingId: string, link: HTMLAnchorElement) => void;
}
export interface HeadingOutlineHandle extends Destroyable {
    readonly activeId: string | null;
    setActiveId(id: string): void;
}
export declare function bindHeadingOutline(options?: HeadingOutlineOptions): HeadingOutlineHandle;
