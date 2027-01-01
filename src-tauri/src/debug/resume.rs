// A scoped one-shot request. Only the CLI binds the local, owner-only
// Windows pipe, for at most 12 seconds. No command file survives a restart.
// The application checks while the enabled Resume control is mounted.
use super::{output, vault, Session};
use crate::mcp::channel;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{io, path::PathBuf, time::Duration};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

struct Ticket {
    endpoint: String,
    proof: [u8; 32],
}

fn ticket(run: &str, pending: usize) -> Option<Ticket> {
    if run.len() != 36
        || !run.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
        || pending == 0
    {
        return None;
    }
    let endpoint = format!("resume-v1/{}/{run}/{pending}", env!("CARGO_PKG_VERSION"));
    // The local pipe name contains only the digest of the endpoint. Use
    // a separate value to reject a look-alike pipe, even for this user.
    let proof = Sha256::digest(format!("resume-request/{endpoint}")).into();
    Some(Ticket { endpoint, proof })
}

fn authorized(doc: &Value, pending: usize) -> Option<Ticket> {
    if doc.get("pass").is_some() {
        return None;
    }
    let run = &doc["data"]["profileRun"];
    let model = &doc["data"]["analysis"];
    let id = run["id"].as_str()?;
    if !model.is_null() && (model["id"] != id || model["cloud"] != true) {
        return None;
    }
    let items = run["items"].as_array()?;
    if items
        .iter()
        .filter(|item| item["state"] == "queued")
        .count()
        != pending
    {
        return None;
    }
    ticket(id, pending)
}

async fn send_once(target: &Ticket) -> io::Result<()> {
    let pipe = channel::bind(&target.endpoint)?;
    let mut pipe = channel::accept(pipe).await?;
    pipe.write_all(&target.proof).await?;
    if pipe.read_u8().await? != 1 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}

pub(super) fn request(dir: PathBuf, args: &[String]) {
    let handle = || -> Option<&'static str> {
        let [_, raw] = args else { return None };
        let pending = raw.parse::<usize>().ok()?;
        if pending.to_string() != *raw
            || cfg!(debug_assertions)
            || !dir.join("contacts.vault").is_file()
        {
            return None;
        }
        vault::init(dir).ok()?;
        let target = authorized(&vault::load().ok()?, pending)?;
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .ok()?;
        Some(runtime.block_on(async {
            match tokio::time::timeout(Duration::from_secs(12), send_once(&target)).await {
                Ok(Ok(())) => "Ok",
                Ok(Err(_)) => "NotAccepted",
                Err(_) => "NoActiveControl",
            }
        }))
    };
    output(json!({"outcome":handle().unwrap_or("WrongQueue"),"version":env!("CARGO_PKG_VERSION")}));
}

async fn receive(target: &Ticket) -> io::Result<tokio::net::windows::named_pipe::NamedPipeClient> {
    let mut socket = channel::connect(&target.endpoint).await?;
    let mut proof = [0; 32];
    socket.read_exact(&mut proof).await?;
    if proof != target.proof {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    socket.writable().await?;
    Ok(socket)
}

#[tauri::command]
pub async fn debug_resume_tick(
    session: tauri::State<'_, Session>,
    run_id: String,
    pending: usize,
) -> crate::Reply<bool> {
    if cfg!(debug_assertions) || session.guard().is_err() {
        return Ok(false);
    }
    let Some(target) = ticket(&run_id, pending) else {
        return Ok(false);
    };
    let Ok(Ok(socket)) = tokio::time::timeout(Duration::from_millis(500), receive(&target)).await
    else {
        return Ok(false);
    };
    // The caller can only offer the enabled action, never parameters for
    // a model, a chat or a profile. Recheck the unlocked checkpoint after I/O.
    let _guard = session.guard()?;
    let Some(saved) = vault::load().ok().and_then(|d| authorized(&d, pending)) else {
        return Ok(false);
    };
    Ok(saved.endpoint == target.endpoint && matches!(socket.try_write(&[1]), Ok(1)))
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "12345678-4321-4321-8321-000000000001";
    #[test]
    fn only_a_current_unlocked_profile_queue_is_eligible() {
        let mut doc =
            json!({"data":{"profileRun":{"id":ID,"items":[{"state":"ready"},{"state":"queued"}]}}});
        assert!(authorized(&doc, 1).is_some());
        assert!(authorized(&doc, 0).is_none());
        assert!(authorized(&doc, 2).is_none());
        assert!(ticket("bad", 1).is_none());
        doc["data"]["analysis"] = json!({"id":ID,"cloud":false});
        assert!(authorized(&doc, 1).is_none());
        doc["data"]["analysis"]["cloud"] = json!(true);
        assert!(authorized(&doc, 1).is_some());
        doc["data"]["analysis"]["id"] = json!("other");
        assert!(authorized(&doc, 1).is_none());
        doc["data"]["analysis"] = Value::Null;
        doc["pass"] = json!("private");
        assert!(authorized(&doc, 1).is_none());
    }
    #[test]
    fn a_request_is_consumed_once_and_expires_with_the_sender() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let target = ticket(ID, 7).unwrap();
            assert!(receive(&target).await.is_err());
            let sender = tokio::spawn(async { send_once(&ticket(ID, 7).unwrap()).await });
            tokio::time::timeout(Duration::from_secs(3), async {
                tokio::task::yield_now().await;
                assert!(receive(&ticket(ID, 8).unwrap()).await.is_err());
                let mut client = receive(&target).await.unwrap();
                client.write_all(&[1]).await.unwrap();
                sender.await.unwrap().unwrap();
                assert!(receive(&target).await.is_err());
            })
            .await
            .unwrap()
        });
    }
}
