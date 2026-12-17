import { bindHeadingOutline } from "./vendor/pretty-aui/wikilink/outline.js";

export function initialiseOutline(): () => void {
  return bindHeadingOutline().destroy;
}
