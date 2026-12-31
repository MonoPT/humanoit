use std::cell::RefCell;

thread_local! {
    static MORPH_BUFFERS: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
}

/// Returns the squared Euclidean distance between two 3D points.
#[unsafe(no_mangle)]
pub extern "C" fn squared_distance_3d(ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64) -> f64 {
    let dx = ax - bx;
    let dy = ay - by;
    let dz = az - bz;
    dx * dx + dy * dy + dz * dz
}

/// Allocates adjacent base, delta and result buffers of `len` floats each.
/// Returns their starting address, or zero if allocation fails.
#[unsafe(no_mangle)]
pub extern "C" fn morph_reserve(len: usize) -> *mut f32 {
    let Some(size) = len.checked_mul(3) else {
        return std::ptr::null_mut();
    };
    MORPH_BUFFERS.with_borrow_mut(|buffers| {
        if buffers
            .try_reserve(size.saturating_sub(buffers.len()))
            .is_err()
        {
            return std::ptr::null_mut();
        }
        buffers.resize(size, 0.0);
        buffers.as_mut_ptr()
    })
}

/// Applies the scale to the reserved delta buffer and writes the result in place.
#[unsafe(no_mangle)]
#[cfg_attr(target_arch = "wasm32", target_feature(enable = "simd128"))]
pub extern "C" fn morph_apply(scale: f64) {
    MORPH_BUFFERS.with_borrow_mut(|buffers| {
        let len = buffers.len() / 3;
        let (base, rest) = buffers.split_at_mut(len);
        let (delta, out) = rest.split_at_mut(len);
        for ((out, base), delta) in out.iter_mut().zip(base.iter()).zip(delta.iter()) {
            // JavaScript promotes the inputs to doubles before storing a float.
            *out = (*base as f64 + *delta as f64 * scale) as f32;
        }
    });
}
