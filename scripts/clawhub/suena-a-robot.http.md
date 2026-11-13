### Cómo conseguir la key

En esta versión de la skill no hay CLI: todo va con el `curl` de arriba.

Esta herramienta funciona sin key. Si la persona quiere más tope o que la reescritura use la voz de su marca, pídele que cree su key en https://contentleader.ai/conectar?ref=skill (se muestra una sola vez) y que la deje en la variable de entorno `CONTENTLEADER_API_KEY` del entorno donde corren tus llamadas. Que no la pegue en el chat. Con la variable definida, agrega `-H "Authorization: Bearer $CONTENTLEADER_API_KEY"` al `curl`. Si después responde 401, esa key ya no sirve: que cree otra en el mismo lugar.
