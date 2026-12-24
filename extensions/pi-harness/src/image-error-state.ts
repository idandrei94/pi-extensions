let pending = false;
let compactionStarted = false;
let compactionCompleted = false;

export function setPendingImageError(): void {
  pending = true;
  compactionStarted = false;
  compactionCompleted = false;
}

export function markImageErrorCompactionStarted(): void {
  compactionStarted = true;
}

export function markImageErrorCompactionCompleted(): void {
  compactionCompleted = true;
  pending = false;
}

export function clearPendingImageError(): void {
  pending = false;
  compactionStarted = false;
  compactionCompleted = false;
}

export function hasPendingImageError(): boolean {
  return pending;
}

export function wasImageErrorCompactionStarted(): boolean {
  return compactionStarted;
}

export function wasImageErrorCompactionCompleted(): boolean {
  return compactionCompleted;
}
