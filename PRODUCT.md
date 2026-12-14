# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Desktop and touchscreen players who want an immediately readable car-ball game, either in competitive matches or solo practice.

## Product Purpose

Rocket Arena is a browser-based multiplayer car-ball game with competitive matches and solo freeplay. Success means players can enter a room quickly, understand the game state at a glance, and experience responsive, authoritative driving and ball impacts.

## Positioning

The entire playable experience is delivered as a text-reviewable web project: authoritative Rapier simulation, Colyseus synchronization, and a distinctive Three.js world built only from procedural geometry and materials.

## Operating Context

Players use desktop keyboard/gamepad or touchscreen controls. Competitive players join through Quick Match or a six-character Custom Room code; solo players can start Freeplay. All play runs through the authoritative server.

## Capabilities and Constraints

- Two teams, with Quick Match at 3v3 and Custom Rooms up to 4v4; competitive matches last five minutes with golden-goal overtime.
- Cars accelerate, brake, steer, jump, boost, and receive airborne control.
- The server owns all physics; clients send input and render synchronized state.
- No accounts, persistence, database, authentication, skill rating, bot fill, or horizontal scaling.
- Touchscreen devices receive an on-screen virtual joystick and gameplay buttons; desktop keyboard and gamepad controls remain supported.
- Freeplay is a private solo room with no clock, score, or match-ending goals.
- Visuals use Three.js procedural geometry and materials only. No imported models, image textures, fetched resources, or external runtime assets.
- Physical car, ball, arena, and goal dimensions remain the authoritative visual scale.

## Brand Commitments

The product name is Rocket Arena. The world must remain visibly original and use only Rocket Arena wording; it must not reproduce recognizable proprietary vehicles, ball panel layouts, stadium geometry, logos, or branding.

## Evidence on Hand

The repository contains a playable authoritative multiplayer loop, deterministic physics harnesses, lobby and custom-room flows, synchronized HUD state, and procedural renderer code. There are no external visual assets or commercial claims to present.

## Product Principles

- Preserve authoritative playability before visual spectacle.
- Make team, ball, goal, and motion state readable at gameplay distance.
- Build visual identity from reusable procedural systems rather than borrowed assets.
- Spend performance on silhouette, lighting hierarchy, and motion cues that improve play.
- Keep setup local, zero-config, and reviewable from source.
