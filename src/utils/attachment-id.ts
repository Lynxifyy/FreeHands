let nextAttachmentId = 0;
const attachmentIds = new WeakMap<File, string>();

/** Stable per-File identity so same-named attachments stay independent. */
export function getAttachmentId(file: File): string {
  let id = attachmentIds.get(file);
  if (!id) {
    nextAttachmentId += 1;
    id = `attachment-${nextAttachmentId}`;
    attachmentIds.set(file, id);
  }
  return id;
}
