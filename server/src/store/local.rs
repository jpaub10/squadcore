//! Backend local en archivos JSON — solo para desarrollo/pruebas sin credenciales.
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::{collections::HashMap, path::PathBuf, sync::Arc};

#[derive(Clone)]
pub struct LocalStore {
    dir: PathBuf,
    cols: Arc<Mutex<HashMap<String, Map<String, Value>>>>,
}

impl LocalStore {
    pub fn new(dir: PathBuf) -> anyhow::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        Ok(Self { dir, cols: Arc::new(Mutex::new(HashMap::new())) })
    }

    fn file(&self, col: &str) -> PathBuf {
        self.dir.join(format!("{}.json", col.replace('/', "__")))
    }

    fn with_col<R>(&self, col: &str, f: impl FnOnce(&mut Map<String, Value>) -> R) -> R {
        let mut cols = self.cols.lock();
        if !cols.contains_key(col) {
            let m = std::fs::read_to_string(self.file(col))
                .ok()
                .and_then(|s| serde_json::from_str::<Map<String, Value>>(&s).ok())
                .unwrap_or_default();
            cols.insert(col.to_string(), m);
        }
        f(cols.get_mut(col).unwrap())
    }

    fn flush(&self, col: &str, m: &Map<String, Value>) -> anyhow::Result<()> {
        let tmp = self.file(col).with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(m)?)?;
        std::fs::rename(tmp, self.file(col))?;
        Ok(())
    }

    pub fn put(&self, col: &str, id: &str, data: &Value, ts: i64) -> anyhow::Result<()> {
        self.with_col(col, |m| {
            m.insert(id.to_string(), json!({ "ts": ts, "json": data }));
            self.flush(col, m)
        })
    }

    pub fn get(&self, col: &str, id: &str) -> Option<Value> {
        self.with_col(col, |m| m.get(id).map(|v| v["json"].clone()))
    }

    pub fn delete(&self, col: &str, id: &str) -> anyhow::Result<()> {
        self.with_col(col, |m| {
            m.remove(id);
            self.flush(col, m)
        })
    }

    pub fn list(&self, col: &str) -> Vec<(String, Value)> {
        self.with_col(col, |m| m.iter().map(|(k, v)| (k.clone(), v["json"].clone())).collect())
    }

    pub fn recent(&self, col: &str, limit: usize, before: Option<i64>) -> Vec<Value> {
        self.with_col(col, |m| {
            let mut v: Vec<(i64, Value)> = m
                .values()
                .map(|d| (d["ts"].as_i64().unwrap_or(0), d["json"].clone()))
                .filter(|(ts, _)| before.map(|b| *ts < b).unwrap_or(true))
                .collect();
            v.sort_by(|a, b| b.0.cmp(&a.0));
            v.into_iter().take(limit).map(|x| x.1).collect()
        })
    }
}
