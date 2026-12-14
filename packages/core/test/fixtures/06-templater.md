---
type: character
created: <% tp.date.now("YYYY-MM-DD") %>
title: "<% tp.file.title %>"
---
# <% tp.file.title %>

<%* const x = await tp.system.prompt("Faction?") %>
Faction: <% x %>
