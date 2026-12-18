// JavaScript that runs in the sandbox before the script (spec 2.7, 2.8). It takes the
// four host functions off the global object, defines the PAC helpers, and returns the
// invoke function. The host keeps invoke, so the script never sees it or the host functions.
// A helper that needs DNS answers as unresolved, so a script cannot cause a local lookup.

export const HOST_FUNCTIONS = ["__hostSecret", "__hostRandom", "__hostNow", "__hostLog"] as const;

export const PRELUDE = String.raw`(function (g) {
  "use strict";
  var hostSecret = g.__hostSecret, hostRandom = g.__hostRandom, hostNow = g.__hostNow, hostLog = g.__hostLog;
  delete g.__hostSecret; delete g.__hostRandom; delete g.__hostNow; delete g.__hostLog;
  var parse = JSON.parse, stringify = JSON.stringify, freeze = Object.freeze, slice = Array.prototype.slice;
  var DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  var MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  function split(list) {
    var values = slice.call(list);
    var gmt = values[values.length - 1] === "GMT";
    if (gmt) values.pop();
    return { values: values, gmt: gmt, date: new Date(hostNow()) };
  }
  function inRange(low, value, high) {
    return low <= high ? low <= value && value <= high : value >= low || value <= high;
  }
  function dateKey(fields, source) {
    var key = { y: 0, m: 0, d: 0 };
    for (var i = 0; i < fields.length; i++) key[fields[i].k] = source ? source[fields[i].k] : fields[i].v;
    return key.y * 10000 + key.m * 100 + key.d;
  }
  function dateField(value) {
    var month = MONTHS.indexOf(value);
    if (month >= 0) return { k: "m", v: month };
    if (typeof value === "number") return value > 31 ? { k: "y", v: value } : { k: "d", v: value };
    return null;
  }

  g.isPlainHostName = function (host) { return String(host).indexOf(".") < 0; };
  g.dnsDomainIs = function (host, domain) {
    host = String(host); domain = String(domain);
    return host.length >= domain.length && host.slice(host.length - domain.length) === domain;
  };
  g.localHostOrDomainIs = function (host, hostdom) {
    host = String(host); hostdom = String(hostdom);
    return host === hostdom || hostdom.lastIndexOf(host + ".", 0) === 0;
  };
  g.dnsDomainLevels = function (host) { return String(host).split(".").length - 1; };
  g.shExpMatch = function (text, pattern) {
    var source = String(pattern).replace(/[.+^$\{\}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp("^" + source + "$").test(String(text));
  };
  g.convert_addr = function (ip) {
    var b = String(ip).split(".");
    return ((b[0] & 255) << 24) | ((b[1] & 255) << 16) | ((b[2] & 255) << 8) | (b[3] & 255);
  };
  g.dnsResolve = function () { return null; };
  g.isResolvable = function () { return false; };
  g.isInNet = function () { return false; };
  g.myIpAddress = function () { return "127.0.0.1"; };
  g.alert = function (message) { hostLog(String(message)); };

  g.weekdayRange = function () {
    var a = split(arguments);
    var day = a.gmt ? a.date.getUTCDay() : a.date.getDay();
    var first = DAYS.indexOf(a.values[0]);
    var last = a.values.length > 1 ? DAYS.indexOf(a.values[1]) : first;
    return first >= 0 && last >= 0 && inRange(first, day, last);
  };
  g.dateRange = function () {
    var a = split(arguments), d = a.date;
    var now = a.gmt
      ? { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() }
      : { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() };
    var fields = a.values.map(dateField);
    if (fields.length === 0 || fields.indexOf(null) >= 0) return false;
    if (fields.length % 2 === 1) return dateKey(fields, null) === dateKey(fields, now);
    var low = fields.slice(0, fields.length / 2), high = fields.slice(fields.length / 2);
    for (var i = 0; i < low.length; i++) if (low[i].k !== high[i].k) return false;
    return inRange(dateKey(low, null), dateKey(low, now), dateKey(high, null));
  };
  g.timeRange = function () {
    var a = split(arguments), d = a.date, v = a.values;
    var h = a.gmt ? d.getUTCHours() : d.getHours();
    var m = a.gmt ? d.getUTCMinutes() : d.getMinutes();
    var s = a.gmt ? d.getUTCSeconds() : d.getSeconds();
    if (v.length === 1) return h === v[0];
    if (v.length === 2) return inRange(v[0], h, v[1]);
    if (v.length === 4) return inRange(v[0] * 60 + v[1], h * 60 + m, v[2] * 60 + v[3]);
    if (v.length === 6) return inRange(v[0] * 3600 + v[1] * 60 + v[2], h * 3600 + m * 60 + s, v[3] * 3600 + v[4] * 60 + v[5]);
    return false;
  };

  function makeCtx(params) {
    return freeze({
      params: params,
      secret: function (name) { return hostSecret(String(name)); },
      randomString: function (length, alphabet) {
        return alphabet === undefined ? hostRandom(length) : hostRandom(length, String(alphabet));
      },
      now: function () { return hostNow(); },
      log: function (message) { hostLog(String(message)); }
    });
  }
  return function invoke(fn, argsJson, paramsJson) {
    var args = parse(argsJson);
    if (paramsJson !== null) args.unshift(makeCtx(parse(paramsJson)));
    var result = fn.apply(undefined, args);
    return stringify(result === undefined ? null : result);
  };
})(globalThis)`;
