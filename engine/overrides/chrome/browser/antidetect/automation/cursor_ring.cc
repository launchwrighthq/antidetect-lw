#include "chrome/browser/antidetect/automation/cursor_ring.h"

#include <algorithm>
#include <utility>
#include <vector>

#include "base/check.h"

namespace antidetect {

namespace {

uint64_t g_last_seq = 0;

uint64_t SeqOf(const base::DictValue& entry) {
  return static_cast<uint64_t>(entry.FindDouble("seq").value_or(0));
}

}  // namespace

CursorRing::CursorRing(size_t capacity) : capacity_(capacity) {
  CHECK_GT(capacity_, 0u);
}

CursorRing::~CursorRing() = default;

uint64_t CursorRing::Push(base::DictValue entry) {
  const uint64_t seq = ++g_last_seq;
  entry.Set("seq", static_cast<double>(seq));
  entries_.push_back(std::move(entry));
  if (entries_.size() > capacity_) {
    DropOldest();
  }
  return seq;
}

uint64_t CursorRing::Change(
    uint64_t seq,
    base::FunctionRef<void(base::DictValue&)> change) {
  for (base::DictValue& entry : entries_) {
    if (SeqOf(entry) == seq) {
      change(entry);
      const uint64_t next = ++g_last_seq;
      entry.Set("seq", static_cast<double>(next));
      return next;
    }
  }
  return 0;
}

base::DictValue CursorRing::Read(std::string_view key,
                                 double since,
                                 size_t limit) const {
  std::vector<const base::DictValue*> found;
  for (const base::DictValue& entry : entries_) {
    if (static_cast<double>(SeqOf(entry)) > since) {
      found.push_back(&entry);
    }
  }
  std::sort(found.begin(), found.end(),
            [](const base::DictValue* a, const base::DictValue* b) {
              return SeqOf(*a) < SeqOf(*b);
            });
  if (found.size() > limit) {
    found.resize(limit);
  }
  base::ListValue list;
  for (const base::DictValue* entry : found) {
    list.Append(entry->Clone());
  }
  const double cursor =
      found.empty() ? since : static_cast<double>(SeqOf(*found.back()));
  return base::DictValue()
      .Set(key, std::move(list))
      .Set("cursor", cursor)
      .Set("truncated", static_cast<double>(dropped_seq_) > since);
}

void CursorRing::Clear() {
  while (!entries_.empty()) {
    DropOldest();
  }
}

void CursorRing::DropOldest() {
  dropped_seq_ = std::max(dropped_seq_, SeqOf(entries_.front()));
  entries_.pop_front();
}

}  // namespace antidetect
