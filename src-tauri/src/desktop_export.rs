//! A user-selected Telegram Desktop export. Only group titles, senders and
//! message numbers leave the parser. Never follow media paths in the document.
use crate::{Reply, Session};
use serde::{
    de::{Error, IgnoredAny, SeqAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use std::{
    collections::HashMap,
    fmt,
    fs::File,
    io::{BufReader, Read},
    path::Path,
};
use tauri::State;

const MAX_FILE: u64 = 512 * 1024 * 1024;
const MAX_AUTHORS: usize = 100_000;
const MAX_ID: u64 = (1 << 52) - 1;
const INVALID: &str = "Выберите файл result.json из экспорта Telegram Desktop.";
const LARGE: &str = "Экспорт больше 512 МБ. Выберите отдельную группу или меньший период.";
const MANY: &str = "Слишком много авторов. Экспортируйте группы по отдельности.";

#[derive(Serialize, Debug)]
pub struct Group {
    id: String,
    title: String,
    public: bool,
    authors: Vec<Author>,
}

#[derive(Serialize, Debug)]
struct Author {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    post: Option<String>,
}

#[derive(Deserialize)]
struct Message {
    #[serde(rename = "type")]
    kind: Option<String>,
    from_id: Option<String>,
    from: Option<String>,
    id: Option<i64>,
}

#[derive(Deserialize)]
struct Account {
    user_id: Option<i64>,
}

#[derive(Deserialize)]
struct Chats {
    #[serde(deserialize_with = "groups")]
    list: Vec<Group>,
}

// The top level can be either a chat or the full account export. Avoid
// untagged/flatten here, which would buffer the entire message history.
#[derive(Deserialize)]
struct Document<Children> {
    chats: Option<Children>,
    personal_information: Option<Account>,
    #[serde(rename = "type")]
    kind: Option<String>,
    name: Option<String>,
    id: Option<i64>,
    #[serde(default, deserialize_with = "senders")]
    messages: Senders,
}

// Keep labels compatible with transfer.ts, which measures UTF-16 code units.
fn label(raw: &str) -> String {
    let mut result = String::new();
    let mut units = 0;
    for c in raw.trim().chars() {
        if matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}') {
            continue;
        }
        units += c.len_utf16();
        if units > 512 {
            break;
        }
        result.push(if c.is_control() { ' ' } else { c });
    }
    result.trim().to_owned()
}

type Senders = HashMap<u64, (String, u32)>;

fn senders<'de, D: Deserializer<'de>>(d: D) -> Result<Senders, D::Error> {
    struct Messages;
    impl<'de> Visitor<'de> for Messages {
        type Value = Senders;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a list of Telegram messages")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Senders, A::Error> {
            let mut people = Senders::new();
            while let Some(m) = seq.next_element::<Message>()? {
                if m.kind.as_deref() != Some("message") {
                    continue;
                }
                let Some(raw) = m.from_id.as_deref().and_then(|v| v.strip_prefix("user")) else {
                    continue;
                };
                if raw.starts_with('0')
                    || raw.len() > 16
                    || !raw.bytes().all(|b| b.is_ascii_digit())
                {
                    continue;
                }
                let Ok(id @ 1..=MAX_ID) = raw.parse::<u64>() else {
                    continue;
                };
                let post =
                    m.id.filter(|i| (1..=i32::MAX as i64).contains(i))
                        .unwrap_or_default() as u32;
                let name = m.from.as_deref().unwrap_or_default();
                if let Some((previous, last)) = people.get_mut(&id) {
                    if post < *last {
                        continue;
                    }
                    if name != previous.as_str() {
                        let updated = label(name);
                        if !updated.is_empty() {
                            *previous = updated
                        }
                    }
                    *last = post;
                } else {
                    let name = label(name);
                    if name.is_empty() {
                        continue;
                    }
                    if people.len() >= MAX_AUTHORS {
                        return Err(A::Error::custom(MANY));
                    }
                    people.insert(id, (name, post));
                }
            }
            Ok(people)
        }
    }
    d.deserialize_seq(Messages)
}

impl<T> Document<T> {
    fn group(self) -> Option<Group> {
        let kind = self.kind.as_deref()?;
        if !matches!(
            kind,
            "private_group" | "private_supergroup" | "public_supergroup"
        ) {
            return None;
        }
        let id = self.id.filter(|id| (1..=MAX_ID as i64).contains(id))?;
        let title = label(&self.name?);
        if title.is_empty() || self.messages.is_empty() {
            return None;
        }
        let authors = self
            .messages
            .into_iter()
            .map(|(id, (name, post))| Author {
                id: id.to_string(),
                name,
                post: (kind != "private_group" && post > 0).then(|| post.to_string()),
            })
            .collect();
        Some(Group {
            id: id.to_string(),
            title,
            public: kind == "public_supergroup",
            authors,
        })
    }
}

fn groups<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Group>, D::Error> {
    struct List;
    impl<'de> Visitor<'de> for List {
        type Value = Vec<Group>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a list of Telegram chats")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Vec<Group>, A::Error> {
            let mut groups = Vec::new();
            let mut count = 0;
            while let Some(chat) = seq.next_element::<Document<IgnoredAny>>()? {
                if let Some(group) = chat.group() {
                    count += group.authors.len();
                    if count > MAX_AUTHORS {
                        return Err(A::Error::custom(MANY));
                    }
                    groups.push(group);
                }
            }
            Ok(groups)
        }
    }
    d.deserialize_seq(List)
}

fn parse(reader: impl Read) -> Reply<Vec<Group>> {
    let mut input = reader.take(MAX_FILE + 1);
    let result = serde_json::from_reader::<_, Document<Chats>>(&mut input);
    if input.limit() == 0 {
        return Err(LARGE.into());
    }
    // Never return serde's diagnostics. They can contain private text.
    let doc = result.map_err(|e| {
        if e.to_string().starts_with(MANY) {
            MANY
        } else {
            INVALID
        }
    })?;
    let mut groups = if let Some(chats) = doc.chats {
        let own = doc
            .personal_information
            .and_then(|p| p.user_id)
            .map(|id| id.to_string());
        let mut list = chats.list;
        if let Some(id) = own {
            for group in &mut list {
                group.authors.retain(|a| a.id != id);
            }
            list.retain(|g| !g.authors.is_empty());
        }
        list
    } else if doc.kind.is_some() && doc.id.is_some() {
        doc.group().into_iter().collect()
    } else {
        return Err(INVALID.into());
    };
    for group in &mut groups {
        group
            .authors
            .sort_unstable_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    }
    Ok(groups)
}

fn read_export(path: &Path) -> Reply<Vec<Group>> {
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("json"))
    {
        return Err(INVALID.into());
    }
    const UNREADABLE: &str = "Не удалось открыть выбранный файл.";
    let file = File::open(path).map_err(|_| UNREADABLE)?;
    let metadata = file.metadata().map_err(|_| UNREADABLE)?;
    if !metadata.is_file() {
        return Err(INVALID.into());
    }
    if metadata.len() > MAX_FILE {
        return Err(LARGE.into());
    }
    parse(BufReader::with_capacity(64 * 1024, file))
}

#[tauri::command]
pub async fn desktop_export(session: State<'_, Session>) -> Reply<Option<Vec<Group>>> {
    drop(session.guard()?);
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Выберите result.json из Telegram Desktop")
        .add_filter("Экспорт Telegram Desktop", &["json"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    drop(session.guard()?);
    let path = file.path().to_owned();
    let result = tauri::async_runtime::spawn_blocking(move || read_export(&path))
        .await
        .map_err(|_| "Ошибка чтения экспорта.")?;
    drop(session.guard()?);
    result.map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn preview(doc: Value) -> Value {
        let bytes = serde_json::to_vec(&doc).unwrap();
        serde_json::to_value(parse(&bytes[..]).unwrap()).unwrap()
    }

    #[test]
    fn deduplicates_by_id_and_preserves_only_sender_and_last_post() {
        let doc = json!({
            "type":"private_supergroup", "id":12345678912i64, "name":" Конференция ",
            "messages":[
                {"id":42,"type":"message","from":"Тест","from_id":"user12345678910",
                 "text":["скрытый текст", {"type":"link","text":"https://example.com"}],
                 "photo":"../hidden/photo.png","forwarded_from":"Другой человек"},
                {"id":12,"type":"message","from":"Старое имя","from_id":"user12345678910"},
                {"id":43,"type":"service","from":"Другой","from_id":"user2"},
                {"id":44,"type":"message","from":"Канал","from_id":"channel7"},
                {"id":45,"type":"message","from":"Группа","from_id":"chat8"},
                {"id":46,"type":"message","from":null,"from_id":"user3"},
                {"id":47,"type":"message","from":"Тест","from_id":"user4"}
            ]
        });
        assert_eq!(
            preview(doc),
            json!([{
                "id":"12345678912", "title":"Конференция","public":false,
                "authors":[{"id":"12345678910","name":"Тест","post":"42"},{"id":"4","name":"Тест","post":"47"}]
            }])
        );
    }

    #[test]
    fn full_export_excludes_owner_private_chats_channels_and_left_groups() {
        let chat = |kind, id| {
            json!({"id":id, "name":"Форум", "type":kind, "messages":[
                {"id":7,"type":"message","from":"Я","from_id":"user1"},
                {"id":9,"type":"message","from":"Автор","from_id":"user2"}
            ]})
        };
        let doc = json!({
            "personal_information":{"user_id":1,"phone_number":"hidden"},
            "sessions":{"list":[{"ip":"hidden"}]},
            "chats":{"list":[chat("personal_chat",3),chat("private_channel",4),
                chat("public_channel",5),chat("bot_chat",6),chat("private_group",7),
                chat("public_supergroup",8),chat("saved_messages",9)]},
            "left_chats":{"list":[chat("private_supergroup",10)]}
        });
        assert_eq!(
            preview(doc),
            json!([
                {"id":"7","title":"Форум","public":false,"authors":[{"id":"2","name":"Автор"}]},
                {"id":"8","title":"Форум","public":true,"authors":[{"id":"2","name":"Автор","post":"9"}]}
            ])
        );
    }

    #[test]
    fn ignores_invalid_user_ids_and_does_not_build_invalid_post_links() {
        let mut messages: Vec<_> = [
            "user0",
            "user+2",
            "user002",
            "user-1",
            "user4503599627370496",
            "user1/2",
        ]
        .into_iter()
        .map(|id| json!({"type":"message","from":"Х","from_id":id}))
        .collect();
        messages.push(
            json!({"type":"message","from":"Имя\nФамилия\u{202e}","from_id":"user9","id":-5}),
        );
        let doc = json!({"type":"private_supergroup","name":"Встреча","id":1,"messages":messages});
        assert_eq!(
            preview(doc)[0]["authors"],
            json!([{"id":"9","name":"Имя Фамилия"}])
        );
        assert_eq!(label(&"😀".repeat(300)).encode_utf16().count(), 512);
    }

    #[test]
    fn rejects_other_files_and_never_echoes_private_fields() {
        for bad in [
            r#"{"private":"text"}"#,
            r#"{"type":"private_group","id":"hidden"}"#,
            "<html>",
        ] {
            assert_eq!(parse(bad.as_bytes()).unwrap_err(), INVALID);
        }
        assert_eq!(
            read_export(Path::new("messages.html")).unwrap_err(),
            INVALID
        );
    }
}
