//! Phase 0 spike: tile a very large map image into a Leaflet tile pyramid.
//!
//! Usage:
//!   tiler generate <out.png> <size>        make a procedural test map of size x size pixels
//!   tiler tile <in.png> <out_dir> [jpg|png] decode, then write {z}/{x}/{y}.{ext} for every zoom level
use image::{imageops, DynamicImage, GenericImageView, ImageBuffer, Rgb, RgbImage};
use rayon::prelude::*;
use std::{env, fs, path::Path, time::Instant};

const TILE: u32 = 256;

fn main() {
    let args: Vec<String> = env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("generate") => generate(&args[2], args[3].parse().unwrap()),
        Some("tile") => tile(&args[2], &args[3], args.get(4).map(String::as_str).unwrap_or("jpg")),
        _ => eprintln!("usage: tiler generate <out.png> <size> | tiler tile <in.png> <out_dir> [jpg|png]"),
    }
}

/// Cheap value noise so the test image has real detail (compresses like a real map, not like a flat colour).
fn noise(x: f32, y: f32) -> f32 {
    let h = |ix: i32, iy: i32| -> f32 {
        let mut n = (ix.wrapping_mul(374761393)).wrapping_add(iy.wrapping_mul(668265263)) as u32;
        n = (n ^ (n >> 13)).wrapping_mul(1274126177);
        ((n ^ (n >> 16)) & 0xffff) as f32 / 65535.0
    };
    let (x0, y0) = (x.floor() as i32, y.floor() as i32);
    let (fx, fy) = (x - x0 as f32, y - y0 as f32);
    let (sx, sy) = (fx * fx * (3.0 - 2.0 * fx), fy * fy * (3.0 - 2.0 * fy));
    let a = h(x0, y0) + (h(x0 + 1, y0) - h(x0, y0)) * sx;
    let b = h(x0, y0 + 1) + (h(x0 + 1, y0 + 1) - h(x0, y0 + 1)) * sx;
    a + (b - a) * sy
}

fn generate(out: &str, size: u32) {
    let t = Instant::now();
    let mut img: RgbImage = ImageBuffer::new(size, size);
    img.par_chunks_mut((size * 3) as usize).enumerate().for_each(|(y, row)| {
        for x in 0..size as usize {
            let (fx, fy) = (x as f32 / size as f32, y as f32 / size as f32);
            let mut e = 0.0;
            let mut amp = 1.0;
            let mut freq = 4.0;
            for _ in 0..7 { e += noise(fx * freq, fy * freq) * amp; amp *= 0.5; freq *= 2.0; }
            e /= 1.98;
            let c: [u8; 3] = if e < 0.48 { [40, 80, (140.0 + e * 120.0) as u8] }           // sea
                else if e < 0.5 { [200, 190, 140] }                                       // beach
                else if e < 0.65 { [(60.0 + e * 60.0) as u8, (120.0 + e * 60.0) as u8, 60] } // land
                else if e < 0.75 { [110, 100, 80] }                                       // hills
                else { [230, 230, 235] };                                                 // peaks
            // grid lines every 1024 px help to see tile seams
            let grid = x % 1024 == 0 || y % 1024 == 0;
            row[x * 3..x * 3 + 3].copy_from_slice(if grid { &[0, 0, 0] } else { &c });
        }
    });
    println!("generated {size}x{size} in {:?}", t.elapsed());
    let t = Instant::now();
    img.save(out).unwrap();
    println!("saved {out} ({} MB) in {:?}", fs::metadata(out).unwrap().len() / 1_000_000, t.elapsed());
}

fn tile(input: &str, out_dir: &str, ext: &str) {
    let total = Instant::now();
    let t = Instant::now();
    // The image crate refuses images over 512 MB decoded by default; a 16k x 16k map needs ~1 GB (RGBA).
    let mut reader = image::ImageReader::open(input).expect("open image").with_guessed_format().unwrap();
    reader.no_limits();
    let img: DynamicImage = reader.decode().expect("decode image");
    let (w, h) = img.dimensions();
    println!("decoded {w}x{h} in {:?}", t.elapsed());
    let mut level: RgbImage = img.into_rgb8();
    // max zoom: tiles at full resolution
    let max_z = ((w.max(h) as f32) / TILE as f32).log2().ceil() as u32;
    let mut tiles = 0usize;
    for z in (0..=max_z).rev() {
        let t = Instant::now();
        let (lw, lh) = level.dimensions();
        let nx = lw.div_ceil(TILE);
        let ny = lh.div_ceil(TILE);
        let coords: Vec<(u32, u32)> = (0..nx).flat_map(|x| (0..ny).map(move |y| (x, y))).collect();
        coords.par_iter().for_each(|&(x, y)| {
            let dir = Path::new(out_dir).join(z.to_string()).join(x.to_string());
            fs::create_dir_all(&dir).unwrap();
            let tw = TILE.min(lw - x * TILE);
            let th = TILE.min(lh - y * TILE);
            let mut tile: RgbImage = ImageBuffer::from_pixel(TILE, TILE, Rgb([20, 30, 50]));
            let view = imageops::crop_imm(&level, x * TILE, y * TILE, tw, th).to_image();
            imageops::replace(&mut tile, &view, 0, 0);
            tile.save(dir.join(format!("{y}.{ext}"))).unwrap();
        });
        tiles += coords.len();
        println!("zoom {z}: {nx}x{ny} tiles in {:?}", t.elapsed());
        if z > 0 {
            level = imageops::resize(&level, (lw / 2).max(1), (lh / 2).max(1), imageops::FilterType::Triangle);
        }
    }
    let meta = format!("{{\"width\":{w},\"height\":{h},\"maxZoom\":{max_z},\"tileSize\":{TILE},\"ext\":\"{ext}\"}}");
    fs::write(Path::new(out_dir).join("meta.json"), meta).unwrap();
    println!("TOTAL: {tiles} tiles in {:?}", total.elapsed());
}
