/// Returns the squared Euclidean distance between two 3D points.
#[unsafe(no_mangle)]
pub extern "C" fn squared_distance_3d(ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64) -> f64 {
    let dx = ax - bx;
    let dy = ay - by;
    let dz = az - bz;
    dx * dx + dy * dy + dz * dz
}
