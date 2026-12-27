// STEPPEOPLE.1: the address blocks of the two server networks that open the
// public pages in a real browser without being a person. server-networks.js
// is the one reader; the rule and its reasons are in docs/rules/conventions.md.
//
// Neither list was typed by hand and neither is a guess: each is a merge of a
// public source, read on 27 Dec 2026.
//
// META_BLOCKS: Meta's own network, AS32934.
//   Source: the routing registries' entries for that network number, as the
//   RADB server returns them (it also carries RIPE's and ARIN's entries and
//   the signed route authorisations),
//     whois -h whois.radb.net -- '-i origin AS32934'
//   1,132 distinct blocks (456 IPv4, 676 IPv6), merged into the fewest blocks
//   that hold exactly the same addresses.
//   An entry in a registry is made by whoever holds the addresses, not by
//   Meta, so that lookup gives candidates and not facts. Each merged block was
//   then looked up at its regional registry (`whois <its first address>`) and
//   is listed only because its registration names a Meta company: Meta
//   Platforms, Meta Platforms Ireland, Facebook Singapore, Facebook South
//   Africa, Facebook Israel, or Edge Network Services (whose IPv4 block Meta's
//   own maintainer registers). That kept 22 IPv4 and 6 IPv6 blocks and left
//   one out: a /64 inside another operator's addresses, which that operator
//   had registered under Meta's number. server-networks.test.js holds it out.
//   Meta's offices are on another network (AS54115) and are not listed: the
//   people in them are people.
//
// AMAZON_OREGON_BLOCKS: every block Amazon publishes for its rented servers
//   (service "EC2") in its Oregon region (us-west-2), and no other region.
//   Source: https://ip-ranges.amazonaws.com/ip-ranges.json as published
//   2026-12-27-11-27-05 (171 rows), merged the same way: 135 IPv4 blocks
//   holding 10,761,840 addresses. Amazon files the region's small sites in
//   other western US cities under it too (about 2% of these addresses): rented
//   servers like the rest. IPv4 only: every address the limiter held for this
//   route when it was read that day (177 buckets) was IPv4, and Amazon's IPv6
//   list for the region is another 254 blocks.
//
// To refresh a list: read its source again, merge it (Python's
// ipaddress.collapse_addresses does it) and compare the result with the list
// here before changing anything. Look a new block up before adding it: Meta's
// at its regional registry, kept only if the registration names a Meta
// company; Amazon's must be an EC2 row of us-west-2 in the file. Take off a
// block that has gone from the source. Then update the counts here and the
// checked values in server-networks.test.js (Meta's table; Amazon's count,
// total and fingerprint).
// A list that has gone stale mostly errs towards counting: a newer block's
// loads get through, as every load did before the rule. It can leave people
// out only if a listed block has since passed to someone else, which is a
// reason to refresh the list and never one to widen it.

export const META_BLOCKS = [
  '31.13.24.0/21', '31.13.64.0/18', '45.64.40.0/22', '57.141.0.0/19', '57.141.32.0/22',
  '57.144.0.0/14', '66.220.144.0/20', '69.63.176.0/20', '69.171.224.0/19', '74.119.76.0/22',
  '102.132.96.0/20', '103.4.96.0/22', '129.134.0.0/16', '147.75.208.0/20', '157.240.0.0/16',
  '163.70.128.0/17', '163.77.128.0/17', '173.252.64.0/18', '179.60.192.0/22', '185.60.216.0/22',
  '185.89.216.0/22', '204.15.20.0/22',
  '2401:db00::/32', '2620:0:1c00::/40', '2803:6080::/29', '2a03:2880::/31',
  '2a03:2887:ff2c::/47', '2a03:83e0::/30',
]

export const AMAZON_OREGON_BLOCKS = [
  '1.178.1.0/24', '1.178.9.0/24', '1.178.65.0/24', '3.2.68.0/24', '3.2.106.0/24', '3.4.3.0/24',
  '3.4.4.0/24', '3.4.6.0/24', '3.5.76.0/22', '3.5.80.0/21', '3.42.128.0/17', '5.174.0.0/16',
  '15.129.40.0/23', '15.129.48.0/23', '15.129.60.0/24', '15.129.84.0/23', '15.177.80.0/24', '15.181.0.0/19',
  '15.181.64.0/20', '15.181.116.0/22', '15.181.128.0/20', '15.181.245.0/24', '15.181.248.0/24', '15.181.250.0/23',
  '15.181.252.0/23', '15.193.7.0/24', '15.193.136.0/22', '15.220.0.0/19', '15.220.32.0/21', '15.220.40.0/22',
  '15.220.200.0/21', '15.220.208.128/26', '15.220.224.0/23', '15.220.226.0/24', '15.220.252.0/22', '15.253.0.0/16',
  '15.254.0.0/16', '16.15.32.0/20', '16.71.0.0/17', '16.144.0.0/14', '16.148.0.0/16', '16.214.8.0/22',
  '18.34.48.0/20', '18.34.244.0/22', '18.88.128.0/18', '18.98.0.0/18', '18.236.0.0/15', '18.246.0.0/16',
  '23.254.24.0/22', '32.184.0.0/13', '34.208.0.0/12', '35.50.128.0/21', '35.50.145.0/24', '35.54.40.0/22',
  '35.54.62.0/23', '35.55.36.0/22', '35.55.126.0/23', '35.71.64.0/22', '35.80.0.0/12', '35.128.64.0/18',
  '35.155.0.0/16', '35.160.0.0/13', '40.168.255.0/24', '43.226.27.0/24', '44.224.0.0/11', '50.112.0.0/16',
  '52.10.0.0/15', '52.12.0.0/15', '52.24.0.0/14', '52.32.0.0/13', '52.40.0.0/14', '52.46.180.0/22',
  '52.75.0.0/16', '52.88.0.0/15', '52.94.116.0/22', '52.94.248.96/28', '52.94.249.64/28', '52.95.230.0/24',
  '52.95.247.0/24', '52.95.255.112/28', '52.129.224.0/22', '54.68.0.0/14', '54.148.0.0/15', '54.184.0.0/13',
  '54.200.0.0/14', '54.212.0.0/15', '54.214.0.0/16', '54.218.0.0/16', '54.244.0.0/15', '64.27.3.0/24',
  '64.27.10.0/24', '64.66.128.0/23', '64.66.130.0/24', '64.66.134.0/24', '64.113.192.0/22', '64.113.200.0/21',
  '64.113.223.0/24', '64.252.65.0/24', '64.252.70.0/23', '64.252.72.0/23', '66.7.0.0/21', '66.36.2.0/24',
  '70.224.192.0/18', '76.197.128.0/18', '96.0.110.0/23', '96.0.160.0/20', '99.77.130.0/24', '99.77.152.0/24',
  '99.77.186.0/24', '99.77.232.0/24', '99.77.253.0/24', '99.150.56.0/21', '99.151.186.0/23', '100.20.0.0/14',
  '139.56.16.0/23', '139.56.32.0/23', '149.128.64.0/18', '151.148.33.0/24', '155.146.16.0/20', '155.146.112.0/20',
  '155.146.128.0/19', '155.146.160.0/20', '161.188.32.0/20', '162.222.148.0/22', '168.185.7.0/24', '173.83.204.0/23',
  '173.83.224.0/22', '184.32.0.0/12', '198.41.105.0/24', '198.41.106.0/23', '216.198.231.0/24', '216.198.250.0/23',
  '216.244.0.0/24', '216.244.2.0/24', '216.244.5.0/24',
]
