// The CDP endpoint of a launched profile with Playwright and Puppeteer access on
// (automation-port D10, 2.9). LaunchAck, ProfileSummary and the MCP list_profiles
// result carry it, or null when no endpoint is open. connected is true while a
// client holds the WebSocket.
export interface CdpEndpoint {
  wsEndpoint: string;
  httpEndpoint: string;
  connected: boolean;
}
