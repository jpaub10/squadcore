//! Cliente REST mínimo de Firestore (plan Spark) autenticado con Service Account.
//! Cada documento guarda `ts` (entero, para ordenar/paginar) y `json` (payload serializado).
//! Esto evita índices compuestos y mantiene cada operación en 1 lectura/escritura.

use anyhow::{anyhow, Context};
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize, Clone)]
pub struct ServiceAccount {
    pub client_email: String,
    pub private_key: String,
    #[serde(default = "default_token_uri")]
    pub token_uri: String,
    #[serde(default)]
    pub project_id: Option<String>,
}

fn default_token_uri() -> String {
    "https://oauth2.googleapis.com/token".into()
}

#[derive(Clone)]
pub struct Firestore {
    pub project_id: String,
    sa: ServiceAccount,
    http: reqwest::Client,
    token: Arc<Mutex<Option<(String, i64)>>>,
}

pub struct Doc {
    pub id: String,
    pub json: Value,
}

impl Firestore {
    pub fn new(project_id: Option<String>, sa_json: &str) -> anyhow::Result<Self> {
        let sa: ServiceAccount = serde_json::from_str(sa_json).context("serviceAccountKey.json inválido")?;
        let project_id = project_id
            .or_else(|| sa.project_id.clone())
            .ok_or_else(|| anyhow!("falta FIREBASE_PROJECT_ID"))?;
        Ok(Self {
            project_id,
            sa,
            http: reqwest::Client::builder().timeout(std::time::Duration::from_secs(20)).build()?,
            token: Arc::new(Mutex::new(None)),
        })
    }

    pub async fn access_token(&self) -> anyhow::Result<String> {
        let now = chrono::Utc::now().timestamp();
        if let Some((t, exp)) = self.token.lock().clone() {
            if exp - 120 > now {
                return Ok(t);
            }
        }
        let claims = json!({
            "iss": self.sa.client_email,
            "scope": "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase https://www.googleapis.com/auth/cloud-platform",
            "aud": self.sa.token_uri,
            "iat": now,
            "exp": now + 3600,
        });
        let key = jsonwebtoken::EncodingKey::from_rsa_pem(self.sa.private_key.as_bytes())?;
        let assertion = jsonwebtoken::encode(&jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256), &claims, &key)?;
        let res: Value = self
            .http
            .post(&self.sa.token_uri)
            .form(&[("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"), ("assertion", &assertion)])
            .send()
            .await?
            .json()
            .await?;
        let token = res["access_token"].as_str().ok_or_else(|| anyhow!("OAuth falló: {res}"))?.to_string();
        let exp = now + res["expires_in"].as_i64().unwrap_or(3600);
        *self.token.lock() = Some((token.clone(), exp));
        Ok(token)
    }

    fn base(&self) -> String {
        format!("https://firestore.googleapis.com/v1/projects/{}/databases/(default)/documents", self.project_id)
    }

    fn parse_doc(d: &Value) -> Option<Doc> {
        let name = d["name"].as_str()?;
        let id = name.rsplit('/').next()?.to_string();
        let raw = d["fields"]["json"]["stringValue"].as_str()?;
        Some(Doc { id, json: serde_json::from_str(raw).ok()? })
    }

    async fn check(res: reqwest::Response) -> anyhow::Result<Value> {
        let status = res.status();
        let body: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            return Err(anyhow!("Firestore {status}: {body}"));
        }
        Ok(body)
    }

    pub async fn put(&self, col: &str, id: &str, data: &Value, ts: i64) -> anyhow::Result<()> {
        let body = json!({ "fields": {
            "ts": { "integerValue": ts.to_string() },
            "json": { "stringValue": data.to_string() }
        }});
        let res = self
            .http
            .patch(format!("{}/{}/{}", self.base(), col, id))
            .bearer_auth(self.access_token().await?)
            .json(&body)
            .send()
            .await?;
        Self::check(res).await.map(|_| ())
    }

    pub async fn get(&self, col: &str, id: &str) -> anyhow::Result<Option<Value>> {
        let res = self
            .http
            .get(format!("{}/{}/{}", self.base(), col, id))
            .bearer_auth(self.access_token().await?)
            .send()
            .await?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let v = Self::check(res).await?;
        Ok(Self::parse_doc(&v).map(|d| d.json))
    }

    pub async fn delete(&self, col: &str, id: &str) -> anyhow::Result<()> {
        let res = self
            .http
            .delete(format!("{}/{}/{}", self.base(), col, id))
            .bearer_auth(self.access_token().await?)
            .send()
            .await?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(());
        }
        Self::check(res).await.map(|_| ())
    }

    pub async fn list(&self, col: &str) -> anyhow::Result<Vec<Doc>> {
        let mut out = Vec::new();
        let mut page: Option<String> = None;
        loop {
            let mut req = self
                .http
                .get(format!("{}/{}", self.base(), col))
                .bearer_auth(self.access_token().await?)
                .query(&[("pageSize", "300")]);
            if let Some(p) = &page {
                req = req.query(&[("pageToken", p.as_str())]);
            }
            let v = Self::check(req.send().await?).await?;
            if let Some(docs) = v["documents"].as_array() {
                out.extend(docs.iter().filter_map(Self::parse_doc));
            }
            match v["nextPageToken"].as_str() {
                Some(t) if !t.is_empty() => page = Some(t.to_string()),
                _ => break,
            }
        }
        Ok(out)
    }

    /// Últimos `limit` docs de una subcolección ordenados por ts desc (opcionalmente antes de `before`).
    /// `col` es p.ej. "rooms/abc/messages".
    pub async fn recent(&self, col: &str, limit: usize, before: Option<i64>) -> anyhow::Result<Vec<Value>> {
        let (parent, coll_id) = match col.rsplit_once('/') {
            Some((p, c)) => (format!("{}/{}", self.base(), p), c.to_string()),
            None => (self.base(), col.to_string()),
        };
        let mut q = json!({
            "from": [{ "collectionId": coll_id }],
            "orderBy": [{ "field": { "fieldPath": "ts" }, "direction": "DESCENDING" }],
            "limit": limit,
        });
        if let Some(b) = before {
            q["where"] = json!({ "fieldFilter": {
                "field": { "fieldPath": "ts" }, "op": "LESS_THAN", "value": { "integerValue": b.to_string() }
            }});
        }
        let res = self
            .http
            .post(format!("{parent}:runQuery"))
            .bearer_auth(self.access_token().await?)
            .json(&json!({ "structuredQuery": q }))
            .send()
            .await?;
        let v = Self::check(res).await?;
        Ok(v.as_array()
            .map(|arr| arr.iter().filter_map(|r| Self::parse_doc(&r["document"]).map(|d| d.json)).collect())
            .unwrap_or_default())
    }

    /// Publica `firestore.rules` mediante la Firebase Rules API (crea ruleset + release).
    pub async fn deploy_rules(&self, source: &str) -> anyhow::Result<String> {
        let token = self.access_token().await?;
        let p = &self.project_id;
        let rs: Value = Self::check(
            self.http
                .post(format!("https://firebaserules.googleapis.com/v1/projects/{p}/rulesets"))
                .bearer_auth(&token)
                .json(&json!({ "source": { "files": [{ "name": "firestore.rules", "content": source }] } }))
                .send()
                .await?,
        )
        .await?;
        let ruleset = rs["name"].as_str().ok_or_else(|| anyhow!("respuesta sin ruleset"))?.to_string();
        let release = format!("projects/{p}/releases/cloud.firestore");
        let patch = self
            .http
            .patch(format!("https://firebaserules.googleapis.com/v1/{release}"))
            .bearer_auth(&token)
            .json(&json!({ "release": { "name": release, "rulesetName": ruleset } }))
            .send()
            .await?;
        if patch.status() == reqwest::StatusCode::NOT_FOUND {
            Self::check(
                self.http
                    .post(format!("https://firebaserules.googleapis.com/v1/projects/{p}/releases"))
                    .bearer_auth(&token)
                    .json(&json!({ "name": release, "rulesetName": ruleset }))
                    .send()
                    .await?,
            )
            .await?;
        } else {
            Self::check(patch).await?;
        }
        Ok(ruleset)
    }
}
