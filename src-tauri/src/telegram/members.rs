//! One explicit request yields one page. No message reads or background profile fetches.
use super::{basic, id, is_person, string, user_sender, Reply, DENIED, INVALID, LIMIT, NO_ACCESS};
use serde_json::{json, Value};
use std::collections::HashSet;

// TDLib expects signed 32-bit offsets. Leave room for the lookahead row.
const MAX_OFFSET: usize = i32::MAX as usize - LIMIT - 1;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Group {
    Basic(i64),
    Super(i64),
}

impl Group {
    // Keep TDLib's actual group ID from getChat. A chat ID isn't a group ID.
    pub(super) fn from_chat(chat: &Value) -> Option<Self> {
        let kind = &chat["type"];
        match string(kind, "@type") {
            "chatTypeBasicGroup" => id(&kind["basic_group_id"])
                .filter(|n| *n > 0)
                .map(Self::Basic),
            "chatTypeSupergroup"
                if kind["is_channel"] == false && kind["is_direct_messages_group"] != true =>
            {
                id(&kind["supergroup_id"])
                    .filter(|n| *n > 0)
                    .map(Self::Super)
            }
            _ => None,
        }
    }
}

fn offset(cursor: &Value) -> Result<usize, String> {
    match cursor.as_str() {
        None if cursor.is_null() => Ok(0),
        Some("") => Ok(0),
        Some(s) if s.len() <= 10 && s.bytes().all(|c| c.is_ascii_digit()) => s
            .parse::<usize>()
            .ok()
            .filter(|n| (1..=MAX_OFFSET).contains(n))
            .ok_or_else(|| INVALID.into()),
        _ => Err(INVALID.into()),
    }
}

fn denied() -> Value {
    json!({"items":[], "limited":true, "next":"", "access":"denied"})
}

pub(super) fn page(
    group: Group,
    chat: i64,
    query: &str,
    cursor: &Value,
    mut call: impl FnMut(Value) -> Reply,
) -> Reply {
    let start = offset(cursor)?;
    let term = query.trim_start_matches('@').trim();
    if !query.is_empty() && term.is_empty() {
        return Err(INVALID.into());
    }
    // A group can change its settings between pages, or reject the second call.
    let mut request = |req| match call(req) {
        Err(e) if e == DENIED => Ok(None),
        result => result.map(Some),
    };
    let mut hidden = false;
    let mut expected = 0;
    let (response, skip) = match group {
        Group::Basic(group_id) => {
            // Basic groups have at most 200 members. Both methods return a
            // single list with no offset. Page it locally before loading names.
            let req = if term.is_empty() {
                json!({"@type":"getBasicGroupFullInfo","basic_group_id":group_id})
            } else {
                json!({"@type":"searchChatMembers","chat_id":chat,"query":term,"limit":200,
                    "filter":{"@type":"chatMembersFilterMembers"}})
            };
            (request(req)?, start)
        }
        Group::Super(group_id) => {
            let Some(info) =
                request(json!({"@type":"getSupergroupFullInfo","supergroup_id":group_id}))?
            else {
                return Ok(denied());
            };
            if info["can_get_members"] != true {
                return Ok(denied());
            }
            hidden = info["has_hidden_members"] == true;
            let filter = if term.is_empty() {
                expected = info["member_count"].as_u64().unwrap_or_default();
                json!({"@type":"supergroupMembersFilterRecent"})
            } else {
                json!({"@type":"supergroupMembersFilterSearch","query":term})
            };
            // One lookahead row determines whether another explicit request
            // makes sense. total_count is approximate and can include hidden users.
            let req = json!({
                "@type":"getSupergroupMembers",
                "supergroup_id":group_id,
                "filter":filter,
                "offset":start,
                "limit":LIMIT + 1
            });
            (request(req)?, 0)
        }
    };
    let Some(response) = response else {
        return Ok(denied());
    };
    let members = response["members"].as_array().ok_or(INVALID)?;
    let available = members.get(skip..).unwrap_or_default();
    let consumed = available.len().min(LIMIT);
    // Count raw rows, including bots, duplicates and inaccessible users.
    let end = start + consumed;
    let next = if available.len() > consumed && end <= MAX_OFFSET {
        end.to_string()
    } else {
        String::new()
    };
    expected = expected.max(response["total_count"].as_u64().unwrap_or_default());
    let mut limited = hidden || !next.is_empty() || expected > end as u64;
    let mut seen = HashSet::new();
    let mut items = Vec::with_capacity(consumed);
    for member in &available[..consumed] {
        let Some(uid) = user_sender(&member["member_id"]) else {
            continue;
        };
        if !seen.insert(uid) {
            continue;
        }
        // getUser is offline for user sessions. getUserFullInfo is reserved
        // for the explicit profile command. A missing local user isn't fatal.
        let user = match call(json!({"@type":"getUser","user_id":uid})) {
            Err(e) if e == NO_ACCESS || e == DENIED => {
                limited = true;
                continue;
            }
            result => result?,
        };
        if id(&user["id"]) != Some(uid) {
            limited = true;
            continue;
        }
        if is_person(&user) {
            items.push(basic(&user)?);
        }
    }
    let mut page = json!({"items":items, "limited":limited, "next":next});
    if hidden {
        page["access"] = json!("hidden");
    }
    Ok(page)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::telegram::{error, SIGN_IN};

    fn member(uid: i64) -> Value {
        json!({"member_id":{"@type":"messageSenderUser","user_id":uid}})
    }

    fn user(req: &Value) -> Reply {
        assert_eq!(req["@type"], "getUser");
        Ok(
            json!({"id":req["user_id"], "type":{"@type":"userTypeRegular"},
            "first_name":"Имя","phone_number":"private"}),
        )
    }

    #[test]
    fn browse_uses_group_id_and_advances_by_raw_rows_only_on_request() {
        let group = Group::Super(333);
        let mut pages = 0;
        let mut lookups = 0;
        let mut run = |req: Value| match string(&req, "@type") {
            "getSupergroupFullInfo" => {
                assert_eq!(req["supergroup_id"], 333);
                Ok(json!({"can_get_members":true,"member_count":44}))
            }
            "getSupergroupMembers" => {
                pages += 1;
                assert_eq!(req["filter"]["@type"], "supergroupMembersFilterRecent");
                assert_eq!(req["supergroup_id"], 333);
                assert_eq!(req["limit"], LIMIT + 1);
                let start = req["offset"].as_i64().unwrap();
                let rows = (start + 1..=44)
                    .take(LIMIT + 1)
                    .map(member)
                    .collect::<Vec<_>>();
                Ok(json!({"members":rows, "total_count":0}))
            }
            "getUser" => {
                lookups += 1;
                match req["user_id"].as_i64() {
                    Some(1) => Err(NO_ACCESS.into()),
                    Some(2) => Ok(json!({"id":2,"type":{"@type":"userTypeBot"}})),
                    _ => user(&req),
                }
            }
            _ => panic!("unexpected TDLib method"),
        };
        let first = page(group, -999, "", &json!(""), &mut run).unwrap();
        assert_eq!(first["items"].as_array().unwrap().len(), LIMIT - 2);
        assert_eq!(first["next"], "40");
        assert_eq!(first["items"][0]["id"], "3");
        assert!(first["access"].is_null());
        assert!(!first.to_string().contains("private"));
        let second = page(group, -999, "", &first["next"], &mut run).unwrap();
        assert_eq!(second["items"][0]["id"], "41");
        assert_eq!(second["items"].as_array().unwrap().len(), 4);
        assert_eq!(second["next"], "");
        assert_eq!(second["limited"], false);
        assert_eq!((pages, lookups), (2, 44));
    }

    #[test]
    fn search_honors_hidden_and_rechecks_access_before_the_next_page() {
        let mut can_get = true;
        let mut run = |req: Value| match string(&req, "@type") {
            "getSupergroupFullInfo" => {
                let info = json!({"can_get_members":can_get,"has_hidden_members":true});
                can_get = false;
                Ok(info)
            }
            "getSupergroupMembers" => {
                assert_eq!(req["offset"], 40);
                assert_eq!(
                    req["filter"],
                    json!({"@type":"supergroupMembersFilterSearch","query":"имя"})
                );
                Ok(json!({"members":[member(789),member(789)],"total_count":1000}))
            }
            _ => user(&req),
        };
        let result = page(Group::Super(21), -3, "@имя", &json!("40"), &mut run).unwrap();
        assert_eq!(result["access"], "hidden");
        assert_eq!(result["limited"], true);
        assert_eq!(result["next"], "");
        assert_eq!(result["items"].as_array().unwrap().len(), 1);
        assert_eq!(
            page(Group::Super(21), -3, "", &json!("80"), &mut run).unwrap(),
            denied()
        );
    }

    #[test]
    fn basic_groups_use_distinct_ids_for_browsing_and_searching() {
        for query in ["", "@test"] {
            let result = page(Group::Basic(123), -456, query, &json!("40"), |req| {
                if req["@type"] == "getUser" {
                    return user(&req);
                }
                if query.is_empty() {
                    assert_eq!(
                        req,
                        json!({"@type":"getBasicGroupFullInfo","basic_group_id":123})
                    );
                } else {
                    assert_eq!(req["@type"], "searchChatMembers");
                    assert_eq!(req["query"], "test");
                    assert_eq!(req["chat_id"], -456);
                }
                let rows = (1..=42).map(member).collect::<Vec<_>>();
                Ok(json!({"members":rows}))
            })
            .unwrap();
            assert_eq!(result["items"].as_array().unwrap().len(), 2);
            assert_eq!(result["items"][0]["id"], "41");
            assert_eq!(result["next"], "");
        }
    }

    #[test]
    fn permission_errors_do_not_mask_auth_or_rate_limits() {
        for msg in [
            "CHANNEL_PRIVATE",
            "USER_NOT_PARTICIPANT",
            "CHAT_ADMIN_REQUIRED",
        ] {
            let denied_page = page(Group::Super(33), -44, "", &Value::Null, |req| {
                if req["@type"] == "getSupergroupFullInfo" {
                    return Ok(json!({"can_get_members":true}));
                }
                Err(error(&json!({"code":400,"message":msg})))
            })
            .unwrap();
            assert_eq!(denied_page, denied());
        }
        for message in [SIGN_IN.to_string(), error(&json!({"code":429}))] {
            assert_eq!(
                page(Group::Basic(3), -3, "", &Value::Null, |_| Err(
                    message.clone()
                ))
                .unwrap_err(),
                message
            );
        }
    }

    #[test]
    fn invalid_groups_or_offsets_never_trigger_requests() {
        for bad in [
            json!("-1"),
            json!(1),
            json!("2147483647"),
            json!("bad"),
            json!("+1"),
        ] {
            assert!(page(Group::Basic(3), -3, "", &bad, |_| unreachable!()).is_err());
        }
        assert!(page(Group::Super(4), -4, "@", &Value::Null, |_| unreachable!()).is_err());
        for bad in [json!(-1), json!("9007199254740992"), Value::Null] {
            assert!(Group::from_chat(
                &json!({"type":{"@type":"chatTypeBasicGroup","basic_group_id":bad}})
            )
            .is_none());
        }
        assert!(Group::from_chat(
            &json!({"type":{"@type":"chatTypeSupergroup","supergroup_id":123,
            "is_channel":false,"is_direct_messages_group":true}})
        )
        .is_none());
    }
}
