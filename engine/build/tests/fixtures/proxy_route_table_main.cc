// Runs ProxyRouteTable on the lines of stdin, for test_proxy_route_table.py:
//   port <rule> <port>
//   domain <domain> <rule>
//   key <id> <epoch> <rule> <open>
//   route <host> <id> <epoch> <rule>    prints "<rule> <port>"
//   any                                 prints 1 while an open key has a rule
//   anyrule                             prints 1 while a domain or an open key
//                                       has a rule
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>

#include "net/antidetect/proxy_route_table.h"

int main() {
  net::antidetect::ProxyRouteTable table;
  std::string line;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line);
    std::string command;
    in >> command;
    if (command == "port") {
      uint32_t rule;
      uint16_t port;
      in >> rule >> port;
      table.SetPort(rule, port);
    } else if (command == "domain") {
      std::string domain;
      uint32_t rule;
      in >> domain >> rule;
      table.AddDomain(domain, rule);
    } else if (command == "key") {
      int32_t id;
      net::antidetect::ProxyRouteTable::KeyRule rule;
      in >> id >> rule.epoch >> rule.rule >> rule.open;
      table.SetKey(id, rule);
    } else if (command == "route") {
      std::string host;
      net::antidetect::RouteKey key;
      in >> host >> key.id >> key.epoch >> key.rule;
      const net::antidetect::ProxyRoute route = table.Resolve(host, key);
      std::cout << route.rule << " " << route.port << "\n";
    } else if (command == "any") {
      std::cout << table.AnyOpenKeyRule() << "\n";
    } else if (command == "anyrule") {
      std::cout << table.AnyRule() << "\n";
    } else {
      std::cerr << "unknown line: " << line << "\n";
      return 1;
    }
    if (in.fail()) {
      std::cerr << "bad line: " << line << "\n";
      return 1;
    }
  }
  return 0;
}
