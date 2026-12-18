// A latitude and longitude as the editor and the IP details show them.

export function formatGeo(geo: { lat: number; lon: number }): string {
  return `${geo.lat}, ${geo.lon}`;
}
