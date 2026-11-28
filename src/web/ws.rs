use crate::web::state::{WebBridge, WsEvent};
use axum::{
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::IntoResponse,
};
use tokio::sync::broadcast::error::RecvError;

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(bridge): State<WebBridge>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, bridge))
}

async fn handle_socket(mut socket: WebSocket, bridge: WebBridge) {
    let mut rx = bridge.ws_tx.subscribe();

    loop {
        tokio::select! {
            evt = rx.recv() => {
                match evt {
                    Ok(ws_event) => {
                        if let Ok(payload) = serde_json::to_string(&ws_event)
                            && socket.send(Message::Text(payload.into())).await.is_err()
                        {
                            break;
                        }
                    }
                    Err(RecvError::Lagged(_)) => {
                        let resync = WsEvent::ResyncRequired {
                            reason: "lagged".to_string(),
                        };
                        if let Ok(payload) = serde_json::to_string(&resync)
                            && socket.send(Message::Text(payload.into())).await.is_err()
                        {
                            break;
                        }
                    }
                    Err(RecvError::Closed) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Ping(bytes))) => {
                        if socket.send(Message::Pong(bytes)).await.is_err() {
                            break;
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}
