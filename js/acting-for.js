// When a parent acts for a child, the save carries managedMemberId. An update leaves fields it
// doesn't mention alone, so that mark used to stay on the record, and the access rules then
// refused everyone else's saves to it. These helpers clear it on any later save that is signed
// (has actingUid) but not made for a child. Pure functions, no imports, so Node can test them.

const isSignedForSelf = (data) =>
  !!data && typeof data === 'object' && 'actingUid' in data && !('managedMemberId' in data);

/** The data to send with updateDoc. `clear` makes Firestore's "remove this field" value. */
export function updateFields(data, clear) {
  return isSignedForSelf(data) ? { ...data, managedMemberId: clear() } : data;
}

/** The [data, options] to send with setDoc. Only merging saves can leave an old mark behind. */
export function setFields(data, options, clear) {
  if (!options || !isSignedForSelf(data)) return [data, options];
  if (options.merge) return [updateFields(data, clear), options];
  if (Array.isArray(options.mergeFields)) {
    return [updateFields(data, clear), { ...options, mergeFields: [...options.mergeFields, 'managedMemberId'] }];
  }
  return [data, options];
}
