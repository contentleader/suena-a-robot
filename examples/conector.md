# Ejemplo: escríbeme un post para LinkedIn, desde Claude Code con el conector

Una conversación en Claude Code con el plugin de contentleader instalado. El agente usa las herramientas del conector: no hay key en el equipo ni comandos en la terminal. Necesita cuenta: cada post gasta una generación del plan.

## La primera vez: conectar la cuenta

Recién instalado el plugin, el conector todavía no está conectado. La persona corre:

```text
/mcp
```

El servidor del plugin aparece como `plugin:contentleader:contentleader`, pendiente de autenticar. Al autenticarlo se abre el navegador en contentleader: la persona entra con su cuenta (o la crea) y aprueba con un clic en «¿Conectar Claude a contentleader?». El navegador regresa a Claude Code y las herramientas quedan disponibles. Nadie le pide una key.

Si el navegador está en otra computadora o en el teléfono, la dirección de regreso (`http://localhost:…/callback?…`) no carga: la persona copia la dirección completa de la barra del navegador y la pega en Claude Code antes de dos minutos.

## Lo que pide la persona

> Escríbeme un post para LinkedIn sobre tres hábitos para llegar tranquilo al cierre fiscal.

## Lo que hace el agente

Primero confirma: «Voy a generar un post para LinkedIn sobre "Tres hábitos para llegar tranquilo al cierre fiscal" con tu marca. Gasta una generación de tu plan. ¿Le doy?». Con el sí, llama a la herramienta `generar` del conector con:

```json
{ "tema": "Tres hábitos para llegar tranquilo al cierre fiscal", "canales": ["linkedin"] }
```

La herramienta contesta enseguida con un `trabajo_id` (el de abajo es de ejemplo). El agente se lo dice a la persona y pide el resultado con `estado_trabajo`, que no gasta nada:

```json
{ "trabajo_id": "9b8a7c6d-1234-4abc-8def-0123456789ab" }
```

Si el trabajo todavía no termina, vuelve a llamar a `estado_trabajo` con el mismo id hasta que esté listo.

Si una llamada tarda o no contesta, el agente no vuelve a pedir el post con `curl` ni con el CLI: por esas vías sería una generación nueva. Repetir la misma petición por el conector en los siguientes diez minutos devuelve el mismo trabajo sin cobrar, y `estado_trabajo` con el id lo recupera. Si el conector dejó de responder y ya tiene el id, consultarlo con `npx contentleader trabajo <id>` tampoco cobra.

## Lo que le contesta el agente

Le muestra el post completo, tal como llegó, y las fuentes de los datos que usa para que las revise antes de publicar.

contentleader no publica en redes: la persona copia el texto y lo publica o lo programa en la herramienta que use.
