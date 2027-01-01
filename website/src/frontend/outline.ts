import { bindHeadingOutline } from "@pretty-aui/wikilink/outline";

export function initialiseOutline(): () => void {
  return bindHeadingOutline().destroy;
}
