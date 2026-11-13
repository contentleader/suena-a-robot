### Cómo conseguir la key

En esta versión de la skill no hay CLI: todo va con los `curl` de arriba.

Sin key esta herramienta no funciona. Si `CONTENTLEADER_API_KEY` no está definida (o la API responde 401 con "Falta la API key"), pídele a la persona que cree su key en https://contentleader.ai/conectar?ref=skill (se muestra una sola vez), que la guarde como la variable de entorno `CONTENTLEADER_API_KEY` del entorno donde corren tus llamadas y **no la pegue en el chat**; usa `Authorization: Bearer $CONTENTLEADER_API_KEY` con los `curl` de arriba. Si con la key definida la API responde 401, esa key ya no sirve: que cree otra en el mismo lugar.
