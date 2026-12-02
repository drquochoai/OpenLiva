// Liệt kê mạng của máy để chọn địa chỉ in lên mã QR khán giả.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkInfo {
    pub name: String,
    pub address: String,
    pub kind: &'static str,
    pub audience_friendly: bool,
}

const KIND_ORDER: [&str; 7] = ["wifi", "ethernet", "other", "tailscale", "vpn", "virtual", "linklocal"];

fn octets(address: &str) -> (u32, u32) {
    let mut it = address.split('.').map(|x| x.parse::<u32>().unwrap_or(0));
    (it.next().unwrap_or(0), it.next().unwrap_or(0))
}

pub fn classify_network(name: &str, address: &str) -> &'static str {
    static TS: Lazy<Regex> = Lazy::new(|| Regex::new(r"tailscale").unwrap());
    static VIRT: Lazy<Regex> = Lazy::new(|| Regex::new(r"vethernet|hyper-v|virtualbox|vmware|vbox|docker|wsl|default switch|loopback|npcap").unwrap());
    static VPN: Lazy<Regex> = Lazy::new(|| Regex::new(r"vpn|wireguard|\bwg\d*|openvpn|zerotier|radmin|hamachi|nord|proton|forti|anyconnect|cisco|globalprotect|tap-|tun|wintun|ppp").unwrap());
    static WIFI: Lazy<Regex> = Lazy::new(|| Regex::new(r"wi-?fi|wlan|wireless|802\.11").unwrap());
    static ETH: Lazy<Regex> = Lazy::new(|| Regex::new(r"ethernet|^eth|^en\d|lan|realtek|intel.*connection|usb.*(gbe|ethernet)").unwrap());
    let n = name.to_lowercase();
    let (a, b) = octets(address);
    if a == 169 && b == 254 {
        return "linklocal";
    }
    if TS.is_match(&n) || (a == 100 && (64..=127).contains(&b)) {
        return "tailscale";
    }
    if VIRT.is_match(&n) {
        return "virtual";
    }
    if VPN.is_match(&n) {
        return "vpn";
    }
    if WIFI.is_match(&n) {
        return "wifi";
    }
    if ETH.is_match(&n) {
        return "ethernet";
    }
    "other"
}

fn is_private(address: &str) -> bool {
    let (a, b) = octets(address);
    a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168)
}

pub fn list_networks() -> Vec<NetworkInfo> {
    let mut out: Vec<NetworkInfo> = Vec::new();
    for i in if_addrs::get_if_addrs().unwrap_or_default() {
        if i.is_loopback() {
            continue;
        }
        let std::net::IpAddr::V4(ip) = i.ip() else { continue };
        let address = ip.to_string();
        let name = friendly_name(&i);
        let kind = classify_network(&name, &address);
        let audience_friendly = matches!(kind, "wifi" | "ethernet" | "other") && is_private(&address);
        out.push(NetworkInfo { name, address, kind, audience_friendly });
    }
    out.sort_by(|x, y| {
        (y.audience_friendly as i32 - x.audience_friendly as i32).cmp(&0).then_with(|| {
            let xi = KIND_ORDER.iter().position(|k| *k == x.kind).unwrap_or(9);
            let yi = KIND_ORDER.iter().position(|k| *k == y.kind).unwrap_or(9);
            xi.cmp(&yi)
        })
    });
    out
}

/// Windows: if-addrs trả tên thân thiện ("Wi-Fi", "Ethernet 2") nếu có; nơi khác: "wlan0", "eth0"…
fn friendly_name(i: &if_addrs::Interface) -> String {
    i.name.clone()
}

pub fn pick_address(networks: &[NetworkInfo], preferred: Option<&str>) -> Option<String> {
    if let Some(p) = preferred {
        if networks.iter().any(|n| n.address == p) {
            return Some(p.to_string());
        }
    }
    networks.first().map(|n| n.address.clone())
}
