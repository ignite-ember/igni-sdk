/** Every word the files screen shows, for a host to replace. */

/** The files screen's text. Each left out keeps igni's. */
export interface FilesLabels {
  /** The screen's heading and its accessible name. */
  title: string;
  /** igni opens no files here. */
  notAvailable: string;
  /** The button after a failure. */
  tryAgain: string;
  /** Read the list and the open file again. */
  refresh: string;
  /** The button that picks files to send. */
  upload: string;
  /** Its file picker's accessible name. */
  uploadPicker: string;
  /** While a file is being sent. */
  uploading: (name: string) => string;
  /** Once it was. */
  uploaded: (name: string) => string;
  /** The search box: its placeholder and accessible name. */
  search: string;
  /** Empties the search box. */
  clearSearch: string;
  /** The navigator's accessible name. */
  navigator: string;
  /** The row that leads to the folder above. */
  goUp: string;
  /** Shown as a found file's folder when it is at the top. */
  top: string;
  /** While the list is read. */
  listing: string;
  /** There are no files at all. */
  noFiles: string;
  /** The folder holds nothing. */
  emptyFolder: string;
  /** Nothing answers the search. */
  noMatch: string;
  /** igni sent only part of the list. */
  listCut: (shown: number, total: number) => string;
  /** More answer than are shown. */
  narrow: string;
  /** No file is open. */
  pickFile: string;
  /** The open files' tabs' accessible name. */
  openFiles: string;
  /** A tab's × , given the file's name. */
  closeTab: (name: string) => string;
  /** From a file back to the navigator, in the narrow form. */
  back: string;
  /** Beside the open file's name. */
  readOnly: string;
  /** Show a Markdown file as written. */
  source: string;
  /** Show it rendered. */
  preview: string;
  /** Save the open file. */
  download: string;
  /** While a file is read. */
  reading: (name: string) => string;
  /** The heading over a file that cannot be shown. */
  noPreview: string;
  /** What to do about it. */
  noPreviewHint: string;
  /** Opens the menu of ways to show a file. */
  viewOptions: string;
  /** Puts the cursor in the search box. */
  goToFile: string;
  /** Shows the navigator. */
  showTree: string;
  /** Hides it. */
  hideTree: string;
  /** Which side it is on. */
  treeSide: string;
  /** The side to the file's left. */
  left: string;
  /** The side to the file's right. */
  right: string;
  /** Shows the top folder. */
  projectRoot: string;
  /** Breaks long lines. */
  wordWrap: string;
  /** How wide a tab character is. */
  tabSize: string;
  /** The image controls' accessible name. */
  zoom: string;
  /** Shows the image larger. */
  zoomIn: string;
  /** Shows the image smaller. */
  zoomOut: string;
  /** Fits the image to its panel. */
  zoomFit: string;
  /** The zoom's level while the image is fitted. */
  fitted: string;
}

/** The files screen's text as igni words it. */
export const FILES_LABELS: Readonly<FilesLabels> = Object.freeze({
  title: "Files",
  notAvailable: "Not available here",
  tryAgain: "Try again",
  refresh: "Refresh",
  upload: "Upload",
  uploadPicker: "Files to upload",
  uploading: (name: string) => `Uploading ${name}…`,
  uploaded: (name: string) => `Uploaded ${name}.`,
  search: "Search files…",
  clearSearch: "Clear search",
  navigator: "Project files",
  goUp: "Up one folder",
  top: "Project",
  listing: "Reading the project's files…",
  noFiles: "No files here yet.",
  emptyFolder: "This folder is empty.",
  noMatch: "No files match.",
  listCut: (shown: number, total: number) =>
    `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} files. Some may not be found here.`,
  narrow: "There are more. Keep typing to narrow.",
  pickFile: "Pick a file to read it.",
  openFiles: "Open files",
  closeTab: (name: string) => `Close ${name}`,
  back: "Back",
  readOnly: "Read-only",
  source: "Source",
  preview: "Preview",
  download: "Download",
  reading: (name: string) => `Reading ${name}`,
  noPreview: "No preview for this kind of file.",
  noPreviewHint: "Download it to open it.",
  viewOptions: "View options",
  goToFile: "Go to file",
  showTree: "Show file tree",
  hideTree: "Hide file tree",
  treeSide: "File tree position",
  left: "Left",
  right: "Right",
  projectRoot: "Go to project root",
  wordWrap: "Word wrap",
  tabSize: "Tab size",
  zoom: "Image zoom",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomFit: "Fit to panel",
  fitted: "Fit",
});
