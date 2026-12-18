#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_CURSOR_RING_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_CURSOR_RING_H_

#include <cstddef>
#include <cstdint>
#include <string_view>

#include "base/containers/circular_deque.h"
#include "base/functional/function_ref.h"
#include "base/values.h"

namespace antidetect {

// The entries of one cursor read of engine-ipc.md: readFrameEvents and
// readDialogs. Each push or change gives the entry the next "seq" of one
// process-wide counter, so seq grows across the rings of every tab. The
// ring keeps the newest `capacity` entries.
class CursorRing {
 public:
  explicit CursorRing(size_t capacity);
  CursorRing(const CursorRing&) = delete;
  CursorRing& operator=(const CursorRing&) = delete;
  ~CursorRing();

  // Returns the seq of the new entry.
  uint64_t Push(base::DictValue entry);
  // Runs `change` on the entry with `seq` and gives it a new seq, which it
  // returns. 0 when the entry left the ring.
  uint64_t Change(uint64_t seq,
                  base::FunctionRef<void(base::DictValue&)> change);
  // {<key>: entries with seq above since, cursor, truncated}.
  base::DictValue Read(std::string_view key,
                       double since,
                       size_t limit) const;
  void Clear();

 private:
  void DropOldest();

  const size_t capacity_;
  base::circular_deque<base::DictValue> entries_;
  // The highest seq that left the ring.
  uint64_t dropped_seq_ = 0;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_CURSOR_RING_H_
