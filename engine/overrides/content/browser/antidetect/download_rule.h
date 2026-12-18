#ifndef CONTENT_BROWSER_ANTIDETECT_DOWNLOAD_RULE_H_
#define CONTENT_BROWSER_ANTIDETECT_DOWNLOAD_RULE_H_

#include <string>

namespace download {
class DownloadUrlParameters;
}

namespace content {

class RenderFrameHost;

// The proxy rule of a download (tab-and-domain-proxy spec D6). The request that
// resumes a download names no frame, so the download keeps the rule of its tab
// in its embedder data, which the download databases store. UI thread only.

// The rule that a resume or a retry put in `params`, else the rule of the tab
// of its frame, or "".
std::string AntidetectDownloadRule(
    const download::DownloadUrlParameters& params);

// The rule of the tab of `frame`, whose navigation became a download. With the
// tab gone while a rule exists, a rule that no table holds: the resume fails.
std::string AntidetectInterceptedDownloadRule(RenderFrameHost* frame);

// `data`, a serialized EmbedderDownloadData, with `rule` in it.
std::string AntidetectDownloadData(std::string data, const std::string& rule);

}  // namespace content

#endif  // CONTENT_BROWSER_ANTIDETECT_DOWNLOAD_RULE_H_
