use crate::error::CliError;
use clap::ValueEnum;
use std::f64::consts::PI;

const EARTH_AXIS_A: f64 = 6_378_245.0;
const EARTH_EE: f64 = 0.006_693_421_622_965_943;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, ValueEnum)]
pub enum CoordSystem {
    #[default]
    Wgs84,
    Gcj02,
}

pub fn validate_coords(lat: f64, lng: f64) -> Result<(), CliError> {
    if !lat.is_finite() || !lng.is_finite() || !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lng) {
        return Err(CliError::invalid_args(format!(
            "invalid coordinates: lat={lat}, lng={lng} (expected lat in [-90, 90], lng in [-180, 180])"
        )));
    }
    Ok(())
}

/// Returns true when (lat, lng) lies inside Mainland China's GCJ-02 bounding region,
/// excluding Taiwan, Hong Kong, Macau, Korea, Japan/Okinawa, East China Sea, and neighboring
/// Southeast/South Asia regions (synced with `backend/internal/infrastructure/place/coord_transform.go`).
pub fn is_in_mainland_china(lat: f64, lng: f64) -> bool {
    if !(73.5..=135.1).contains(&lng) || !(18.1..=53.6).contains(&lat) {
        return false;
    }
    // Exclude Taiwan
    if (21.8..=25.4).contains(&lat) && (119.3..=122.2).contains(&lng) {
        return false;
    }
    // Exclude Hong Kong & Macau
    if (22.1..=22.56).contains(&lat) && (113.5..=114.5).contains(&lng) {
        return false;
    }
    // Exclude Japan west of 135.1°E (Kyushu, western Honshu, Shikoku) and Okinawa/Ryukyu
    // (capped at lat <= 38.0 to preserve Jilin/Heilongjiang cities like Yanji/Mudanjiang)
    if lng >= 129.4 && (30.0..=38.0).contains(&lat) {
        return false;
    }
    if lng >= 122.9 && (24.0..=30.2).contains(&lat) {
        return false;
    }
    // Exclude Korean Peninsula & Jeju
    if (124.5..=131.2).contains(&lng) && (33.0..=40.2).contains(&lat) {
        return false;
    }
    // Exclude East China Sea / Pacific east of Zhejiang-Jiangsu-Shandong coastline
    if lat < 37.0 && lng > 123.2 {
        return false;
    }
    // Exclude northern Southeast Asia (Hanoi, Ha Long Bay, Chiang Mai, Chiang Rai, Luang Prabang)
    // while keeping Hainan (lng >= 108.6), Guangxi coast (lat >= 21.4), and southern Yunnan (lat >= 21.14)
    if lat < 21.12 && lng < 108.5 {
        return false;
    }
    // Exclude Myanmar / Bangladesh / Eastern India west of Yunnan & south of Tibet
    if lat < 27.0 && lng < 97.4 {
        return false;
    }
    true
}

pub fn wgs84_to_gcj02(lat: f64, lng: f64) -> (f64, f64) {
    if !is_in_mainland_china(lat, lng) {
        return (lat, lng);
    }
    let (d_lat, d_lng) = gcj_delta(lat, lng);
    (lat + d_lat, lng + d_lng)
}

pub fn gcj02_to_wgs84(gcj_lat: f64, gcj_lng: f64) -> (f64, f64) {
    if !is_in_mainland_china(gcj_lat, gcj_lng) {
        return (gcj_lat, gcj_lng);
    }
    let mut wgs_lat = gcj_lat;
    let mut wgs_lng = gcj_lng;
    for _ in 0..4 {
        let (est_lat, est_lng) = wgs84_to_gcj02(wgs_lat, wgs_lng);
        wgs_lat += gcj_lat - est_lat;
        wgs_lng += gcj_lng - est_lng;
    }
    (wgs_lat, wgs_lng)
}

pub fn normalize_to_wgs84(lat: f64, lng: f64, coord_system: CoordSystem) -> Result<(f64, f64), CliError> {
    validate_coords(lat, lng)?;
    Ok(match coord_system {
        CoordSystem::Wgs84 => (lat, lng),
        CoordSystem::Gcj02 => gcj02_to_wgs84(lat, lng),
    })
}

fn gcj_delta(lat: f64, lng: f64) -> (f64, f64) {
    let d_lat = transform_lat(lng - 105.0, lat - 35.0);
    let d_lng = transform_lng(lng - 105.0, lat - 35.0);
    let rad_lat = lat / 180.0 * PI;
    let mut magic = rad_lat.sin();
    magic = 1.0 - EARTH_EE * magic * magic;
    let sqrt_magic = magic.sqrt();
    let d_lat = (d_lat * 180.0) / ((EARTH_AXIS_A * (1.0 - EARTH_EE)) / (magic * sqrt_magic) * PI);
    let d_lng = (d_lng * 180.0) / (EARTH_AXIS_A / sqrt_magic * rad_lat.cos() * PI);
    (d_lat, d_lng)
}

fn transform_lat(x: f64, y: f64) -> f64 {
    let mut ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * x.abs().sqrt();
    ret += (20.0 * (6.0 * x * PI).sin() + 20.0 * (2.0 * x * PI).sin()) * 2.0 / 3.0;
    ret += (20.0 * (y * PI).sin() + 40.0 * (y / 3.0 * PI).sin()) * 2.0 / 3.0;
    ret += (160.0 * (y / 12.0 * PI).sin() + 320.0 * (y * PI / 30.0).sin()) * 2.0 / 3.0;
    ret
}

fn transform_lng(x: f64, y: f64) -> f64 {
    let mut ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * x.abs().sqrt();
    ret += (20.0 * (6.0 * x * PI).sin() + 20.0 * (2.0 * x * PI).sin()) * 2.0 / 3.0;
    ret += (20.0 * (x * PI).sin() + 40.0 * (x / 3.0 * PI).sin()) * 2.0 / 3.0;
    ret += (150.0 * (x / 12.0 * PI).sin() + 300.0 * (x / 30.0 * PI).sin()) * 2.0 / 3.0;
    ret
}

#[cfg(test)]
mod tests {
    use super::*;

    fn haversine_meters(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
        let r = 6_371_000.0_f64;
        let d_lat = (lat2 - lat1).to_radians();
        let d_lng = (lng2 - lng1).to_radians();
        let a = (d_lat / 2.0).sin().powi(2)
            + lat1.to_radians().cos() * lat2.to_radians().cos() * (d_lng / 2.0).sin().powi(2);
        2.0 * r * a.sqrt().atan2((1.0 - a).sqrt())
    }

    #[test]
    fn domestic_landmarks_convert_within_5_meters() {
        // Beijing Tiananmen: known WGS-84 (39.908722, 116.397499) <-> GCJ-02 (39.910126, 116.403744)
        let (gcj_lat, gcj_lng) = wgs84_to_gcj02(39.908722, 116.397499);
        let (back_lat, back_lng) = gcj02_to_wgs84(gcj_lat, gcj_lng);
        assert!(
            haversine_meters(39.908722, 116.397499, back_lat, back_lng) < 1.0,
            "round-trip error must be < 1m"
        );

        // Shanghai Oriental Pearl: known GCJ-02 (31.239693, 121.499755) -> WGS-84 (~31.241628, 121.495232)
        let (sh_lat, sh_lng) = gcj02_to_wgs84(31.239693, 121.499755);
        let (sh_gcj_lat, sh_gcj_lng) = wgs84_to_gcj02(sh_lat, sh_lng);
        assert!(haversine_meters(31.239693, 121.499755, sh_gcj_lat, sh_gcj_lng) < 1.0);
        // Must have non-trivial shift (> 200m) inside Mainland China
        assert!(haversine_meters(31.239693, 121.499755, sh_lat, sh_lng) > 200.0);

        // Known Tiananmen GCJ-02 landmark verification (< 5m vs published WGS-84)
        let (bj_lat, bj_lng) = gcj02_to_wgs84(39.910126, 116.403744);
        assert!(
            haversine_meters(39.908722, 116.397499, bj_lat, bj_lng) < 5.0,
            "Tiananmen GCJ-02 -> WGS-84 must be within 5m"
        );
    }

    #[test]
    fn overseas_and_excluded_regions_pass_through_with_zero_offset() {
        let cases = [
            (35.6762, 139.6503),  // Tokyo
            (33.5902, 130.4017),  // Fukuoka
            (34.3853, 132.4553),  // Hiroshima
            (26.2124, 127.6809),  // Okinawa (Naha)
            (37.5665, 126.9780),  // Seoul
            (35.1796, 129.0756),  // Busan
            (33.4996, 126.5312),  // Jeju
            (21.0285, 105.8542),  // Hanoi
            (18.7883, 98.9853),   // Chiang Mai
            (19.8833, 102.1347),  // Luang Prabang
            (21.9588, 96.0891),   // Mandalay
            (22.3193, 114.1694),  // Hong Kong
            (22.1987, 113.5439),  // Macau
            (25.0330, 121.5654),  // Taipei
            (48.8566, 2.3522),    // Paris
            (40.7128, -74.0060),  // New York
        ];
        for (lat, lng) in cases {
            let (out_lat, out_lng) = normalize_to_wgs84(lat, lng, CoordSystem::Gcj02).unwrap();
            assert_eq!(
                (out_lat, out_lng),
                (lat, lng),
                "overseas/excluded coord ({lat}, {lng}) must pass through with zero offset"
            );
        }

        // Border mainland China cities must remain inside Mainland China
        let domestic_border = [
            (18.2528, 109.5120), // Sanya, Hainan
            (22.0082, 100.7978), // Xishuangbanna, Yunnan
            (24.0128, 97.8518),  // Ruili, Yunnan
            (29.6525, 91.1721),  // Lhasa, Tibet
            (42.8913, 129.5089), // Yanji, Jilin
            (40.0005, 124.3544), // Dandong, Liaoning
            (24.4798, 118.0894), // Xiamen, Fujian
        ];
        for (lat, lng) in domestic_border {
            assert!(
                is_in_mainland_china(lat, lng),
                "domestic border city ({lat}, {lng}) must remain inside Mainland China"
            );
        }
    }

    #[test]
    fn rejects_invalid_coordinates() {
        assert!(normalize_to_wgs84(95.0, 100.0, CoordSystem::Wgs84).is_err());
        assert!(normalize_to_wgs84(30.0, 190.0, CoordSystem::Gcj02).is_err());
        assert!(normalize_to_wgs84(f64::NAN, 100.0, CoordSystem::Wgs84).is_err());
    }
}
