/* Life Raft Mini: the emergency checklists, adapted from the hub's. [English, Spanish]
   A step is [id, English, Spanish]. A person's ticks hang on the ids, so never reuse one. */
'use strict';

/* "verified" is the day the steps were compared with their sources. */
const list = (id, title, lead, keywords, related, sources, now, next, later) => ({
  id, section: 'checklists', title, summary: lead, keywords, verified: '2026-12-25',
  blocks: [['heading', 'Now', 'Ahora'], ['checks', ...now], ['heading', 'Next', 'Después'], ['checks', ...next], ['heading', 'Later', 'Más adelante'], ['checks', ...later]],
  related, sources
});

const DONE_AFTER = ['after', 'Go through the list for getting back to normal.', 'Repase la lista para volver a la normalidad.'];

module.exports = [
  list('check-power', ['Power outage', 'Apagón'],
    ['What can’t wait, what keeps the house safe, and what to do when the lights are on again.', 'Lo que no puede esperar, lo que mantiene segura la casa y qué hacer cuando vuelva la luz.'],
    ['checklist', 'lista', 'power', 'outage', 'apagón', 'luz'],
    ['power-outage', 'generator-co', 'food-outage', 'check-charging', 'check-after'],
    ['ready-power', 'cdc-outage', 'fda-food-outage', 'ready-fire', 'ready-evacuation', 'cdc-hurricanes'],
    [
      ['headcount', 'Account for everyone, pets too.', 'Confirme que estén todos, también las mascotas.'],
      ['medical', 'Does anybody need power for a medical device, or cold medicine? Switch to the plan for that now.', '¿Alguien necesita electricidad para un aparato médico, o medicinas que se guardan en frío? Siga ahora el plan para eso.'],
      ['report', 'Tell the power company about the outage.', 'Avise del apagón a la compañía de electricidad.'],
      ['fridge', 'Keep the refrigerator and the freezer closed. The refrigerator stays cold for about 4 hours, a full freezer for about 48.', 'Mantenga cerrados el refrigerador y el congelador. El refrigerador se mantiene frío unas 4 horas; un congelador lleno, unas 48.'],
      ['unplug', 'Turn off and unplug appliances and electronics. The power can come back with a surge.', 'Apague y desenchufe los electrodomésticos y aparatos electrónicos. La luz puede volver con una subida de voltaje.'],
      ['light', 'Use flashlights and lanterns, not candles.', 'Use linternas y lámparas, no velas.']
    ],
    [
      ['generator', 'Generator: only outdoors, at least 6 meters (20 feet) from windows, doors and garages, kept dry, and never connected to the wiring of the house.', 'Generador: solo al aire libre, a 6 metros (20 pies) o más de ventanas, puertas y garajes, protegido de la humedad y nunca conectado a la instalación eléctrica de la casa.'],
      ['heat', 'Never heat the home with a gas stove or an oven. Use grills and camp stoves only outdoors.', 'Nunca caliente la casa con la estufa de gas ni con el horno. Use parrillas y cocinas de campamento solo al aire libre.'],
      ['alarm', 'Check that the carbon monoxide alarm works on its battery.', 'Compruebe que la alarma de monóxido de carbono funcione con su batería.'],
      ['bucket', 'Fill sinks, a bathtub or buckets with water for washing while there is some. The water pressure may need power too.', 'Mientras haya agua, llene lavabos, la tina o cubetas para lavarse. La presión del agua también puede depender de la electricidad.'],
      ['battery', 'Write down the battery’s charge and what it runs.', 'Anote cuánta carga tiene la batería y qué alimenta.'],
      ['charge', 'Charge phones, lamps and radios.', 'Cargue teléfonos, lámparas y radios.'],
      ['cold-food', 'The refrigerator has been without power for 4 hours. Eat what spoils first, or put it into a cooler with ice.', 'El refrigerador lleva 4 horas sin electricidad. Coma primero lo que antes se echa a perder, o póngalo en una hielera con hielo.'],
      ['temperature', 'Too hot or too cold at home? Go to a place that has power.', '¿Hace demasiado calor o frío en casa? Vaya a un lugar que tenga electricidad.'],
      ['neighbors', 'Look in on neighbors who may need help.', 'Pase a ver a los vecinos que puedan necesitar ayuda.'],
      ['tell', 'Tell your neighbors what you know.', 'Cuente a sus vecinos lo que sepa.']
    ],
    [
      ['throw-out', 'Throw away food from the refrigerator that was at 4°C (40°F) or warmer for 2 hours or more. When in doubt, throw it out.', 'Tire los alimentos del refrigerador que hayan estado a 4 °C (40 °F) o más durante 2 horas o más. Si tiene dudas, tírelos.'],
      ['medicine', 'The power was out for more than a day? Throw away medicine that has to stay cold, unless its label says otherwise, and ask a doctor or pharmacist for new medicine.', '¿No hubo luz durante más de un día? Tire las medicinas que deben guardarse en frío, salvo que la etiqueta diga otra cosa, y pida nuevas a un médico o farmacéutico.'],
      DONE_AFTER
    ]),

  list('check-water', ['Water trouble', 'Problemas con el agua'],
    ['The tap is dry, or there is an advisory. Which one it is decides what helps.', 'No sale agua del grifo, o hay un aviso. Lo que conviene hacer depende de cuál sea.'],
    ['checklist', 'lista', 'water', 'advisory', 'agua', 'aviso'],
    ['water-safe', 'water-advisory', 'water-store', 'check-after'],
    ['cdc-advisories', 'cdc-water-pdf', 'ready-kit', 'cdc-store', 'fda-food-outage'],
    [
      ['which', 'Find out which advisory it is: boil the water, do not drink it, or do not use it.', 'Averigüe qué aviso es: hervir el agua, no beberla o no usarla.'],
      ['bottled', 'Until you know, use only bottled water for drinking, cooking and brushing teeth.', 'Hasta que lo sepa, use solo agua embotellada para beber, cocinar y lavarse los dientes.'],
      ['boil', 'Boil-water advisory: bring the water to a rolling boil for 1 minute, and let it cool.', 'Aviso de hervir el agua: hiérvala a borbotones durante 1 minuto y déjela enfriar.'],
      ['chemicals', 'Do-not-drink or do-not-use advisory: boiling, bleach and filters can’t make the water safe. Use only bottled water.', 'Aviso de no beber o no usar el agua: ni hervirla, ni el cloro, ni los filtros la hacen segura. Use solo agua embotellada.'],
      ['ice', 'Don’t use ice or water from the refrigerator’s dispenser.', 'No use el hielo ni el agua del dispensador del refrigerador.']
    ],
    [
      ['count', 'Count the water. Each person needs about 4 liters (1 gallon) a day for drinking and washing, and the pets need some too.', 'Cuente el agua. Cada persona necesita unos 4 litros (1 galón) al día para beber y lavarse, y las mascotas también necesitan.'],
      ['fill', 'The tap still runs and there is no advisory? Fill clean containers that have covers.', '¿Todavía sale agua y no hay ningún aviso? Llene recipientes limpios con tapa.'],
      ['baby', 'Baby formula: use the kind that needs no added water, if you can.', 'Fórmula para bebés: si puede, use la que no necesita agua.'],
      ['tell', 'Tell your neighbors about the advisory.', 'Avise a sus vecinos de que hay un aviso.']
    ],
    [
      ['over', 'Wait until the water company says that the water is safe again, and follow its directions for the first use.', 'Espere a que la compañía de agua diga que el agua vuelve a ser segura y siga sus indicaciones para el primer uso.'],
      ['notice-off', 'Tell people that the advisory is over.', 'Avise de que el aviso ha terminado.'],
      ['refill', 'Replace the water that you used.', 'Reponga el agua que usó.']
    ]),

  list('check-storm', ['Severe weather', 'Tiempo severo'],
    ['Thunderstorm, tornado, hurricane, flood, snow or heat. Do what fits, before it arrives.', 'Tormenta eléctrica, tornado, huracán, inundación, nieve o calor. Haga lo que corresponda antes de que llegue.'],
    ['checklist', 'lista', 'storm', 'tornado', 'hurricane', 'flood', 'tormenta', 'huracán', 'inundación'],
    ['thunderstorm', 'tornado', 'flood', 'winter', 'extreme-heat', 'check-leave'],
    ['ready-after', 'ready-flood', 'ready-tornado', 'ready-hurricanes', 'ready-storm', 'ready-winter', 'ready-heat', 'ready-evacuation', 'ready-pets', 'ready-car', 'ready-tech', 'cdc-lightning', 'cdc-hurricanes', 'fda-food-outage'],
    [
      ['listen', 'Turn on a radio, and listen for official warnings.', 'Encienda una radio y escuche los avisos oficiales.'],
      ['thunder', 'Thunder: go indoors or into a closed car, and stay there until 30 minutes after the storm.', 'Truenos: entre en un edificio o en un auto cerrado y quédese allí hasta 30 minutos después de la tormenta.'],
      ['tornado', 'Tornado warning: go to the lowest floor, into a small inner room or the basement, away from windows and doors.', 'Alerta de tornado: baje al piso más bajo, a un cuarto interior pequeño o al sótano, lejos de ventanas y puertas.'],
      ['flood', 'Rising water: go to higher ground or a higher floor. Never walk, swim or drive through it.', 'Si sube el agua: vaya a un terreno más alto o a un piso superior. Nunca camine, nade ni conduzca a través del agua.'],
      ['inside', 'Bring the pets inside.', 'Meta a las mascotas en casa.'],
      ['loose', 'While it is still safe outside, bring in or tie down what the wind could carry away.', 'Mientras todavía se pueda salir sin peligro, meta o amarre lo que el viento pueda llevarse.']
    ],
    [
      ['room', 'Agree on a safe room: an inner room or a closet, without windows.', 'Acuerden un cuarto seguro: un cuarto interior o un clóset sin ventanas.'],
      ['charge', 'Charge phones, radios and lamps now.', 'Cargue ahora teléfonos, radios y lámparas.'],
      ['unplug', 'Unplug electronics.', 'Desenchufe los aparatos electrónicos.'],
      ['count', 'Count water, food and medicine.', 'Cuente el agua, la comida y las medicinas.'],
      ['tank', 'Fill the tank of the car. You may have to leave, or the power may go out.', 'Llene el tanque del auto. Puede que tengan que irse o que se vaya la luz.'],
      ['snow', 'Snow or ice: stay off the roads, and wear several loose, warm layers. Watch each other for frostbite and hypothermia.', 'Nieve o hielo: no salga a la carretera y vístase con varias capas holgadas y abrigadas. Vigílense por si hay congelación o hipotermia.'],
      ['heat', 'Extreme heat: drink plenty, stay in the shade, and look in on the neighbors.', 'Calor extremo: beba mucho líquido, quédese a la sombra y pase a ver a los vecinos.'],
      ['leave', 'Decide early whether you will leave, and where you would go.', 'Decidan a tiempo si se van a ir y adónde irían.']
    ],
    [
      ['lines', 'Stay away from power lines that are down, and report them.', 'Aléjese de los cables eléctricos caídos y avise de ellos.'],
      ['flood-food', 'Keep out of flood water, and don’t eat anything that it may have touched.', 'No se meta en el agua de una inundación ni coma nada que haya podido tocar.'],
      ['check-in', 'Check in with family and friends by text message.', 'Dé señales de vida a familiares y amigos por mensaje de texto.'],
      DONE_AFTER
    ]),

  list('check-nophone', ['No phone or internet', 'Sin teléfono ni internet'],
    ['How to hear news, reach your people, and help the neighbors without it.', 'Cómo enterarse de las noticias, comunicarse con los suyos y ayudar a los vecinos sin ellos.'],
    ['checklist', 'lista', 'phone', 'internet', 'outage', 'teléfono', 'señal'],
    ['messages', 'weather-radio', 'walkie-talkies', 'check-after'],
    ['ready-after', 'ready-tech', 'ready-evacuation', 'ready-money'],
    [
      ['radio', 'Turn on a radio for news and warnings.', 'Encienda una radio para oír noticias y avisos.'],
      ['emergency', 'In an emergency, try {emergency} anyway. The call uses the signal of the phone, not this Wi-Fi.', 'En una emergencia, intente llamar al {emergency} de todos modos. La llamada usa la señal del teléfono, no esta red Wi-Fi.'],
      ['text', 'Send your family a text message. It may get through when a call doesn’t.', 'Envíe un mensaje de texto a su familia. Puede llegar aunque las llamadas no entren.'],
      ['headcount', 'Account for everyone. Who was on the way?', 'Confirme que estén todos. ¿Quién venía en camino?']
    ],
    [
      ['mesh', 'Have mesh radios? Send a test message.', '¿Tienen radios de malla? Envíen un mensaje de prueba.'],
      ['group', 'Check that everybody in your group is OK.', 'Compruebe que todos en su grupo estén bien.'],
      ['outside', 'Choose somebody outside the area whom everybody tries to reach.', 'Elijan a una persona de fuera de la zona a la que todos intenten avisar.'],
      ['meet', 'Agree on a place to meet, and on a time to check in again.', 'Acuerden un lugar de encuentro y una hora para volver a hablarse.'],
      ['guests', 'Tell your neighbors about this Wi-Fi. Its guides work without the internet.', 'Cuente a sus vecinos que existe esta red Wi-Fi. Sus guías funcionan sin internet.'],
      ['cash', 'Count the cash. Cards and cash machines may not work.', 'Cuente el dinero en efectivo. Las tarjetas y los cajeros pueden fallar.']
    ],
    [
      ['again', 'It works again? Tell everybody who may worry.', '¿Ya funciona? Avise a quien pueda estar preocupado.'],
      DONE_AFTER
    ]),

  list('check-leave', ['Leaving home', 'Salir de casa'],
    ['If officials tell you to leave, leave right away. Everything here comes second.', 'Si las autoridades le dicen que se vaya, váyase enseguida. Todo lo de aquí es secundario.'],
    ['checklist', 'lista', 'evacuate', 'evacuation', 'evacuar', 'evacuación'],
    ['evacuate', 'family-plan', 'check-pets', 'check-car'],
    ['ready-evacuation', 'ready-kit', 'ready-skills', 'ready-flood'],
    [
      ['go', 'Told to leave? Go now, by the way that officials name. Don’t take shortcuts.', '¿Le han dicho que se vaya? Salga ya, por la ruta que indiquen las autoridades. No tome atajos.'],
      ['headcount', 'Account for everyone, pets too.', 'Confirme que estén todos, también las mascotas.'],
      ['bag', 'Take the go bags: water, food, medicine, papers, cash and chargers.', 'Llévense las mochilas de emergencia: agua, comida, medicinas, documentos, efectivo y cargadores.'],
      ['keys', 'Take the pets, and your keys.', 'Llévense las mascotas y las llaves.'],
      ['where', 'Decide where you go, and tell somebody outside the area.', 'Decidan adónde van y avisen a alguien de fuera de la zona.']
    ],
    [
      ['clothes', 'Wear sturdy shoes, long pants and long sleeves.', 'Póngase zapatos resistentes, pantalón largo y mangas largas.'],
      ['unplug', 'Unplug small appliances. Leave the refrigerator and the freezer plugged in, unless there may be a flood.', 'Desenchufe los aparatos pequeños. Deje enchufados el refrigerador y el congelador, salvo que pueda haber una inundación.'],
      ['gas', 'Shut off water, gas and electricity if there is damage, or if officials tell you to. Only a professional may turn the gas on again.', 'Cierre el agua y el gas y corte la electricidad si hay daños o si las autoridades lo piden. Solo un profesional debe volver a abrir el gas.'],
      ['lock', 'Close and lock the windows and doors.', 'Cierre con seguro ventanas y puertas.'],
      ['note', 'Leave a note: when you left, and where you are going.', 'Deje una nota: a qué hora salieron y adónde van.'],
      ['mini', 'Is the Mini yours? Take it and its power supply along, if you have room.', '¿La Mini es suya? Si hay espacio, llévesela con su cargador.'],
      ['ride', 'Ask the neighbors whether anybody needs a ride.', 'Pregunte a los vecinos si alguien necesita transporte.'],
      ['one-car', 'Take one car for the family, if everybody fits.', 'Si caben todos, vayan en un solo auto.']
    ],
    [
      ['water', 'On the way, never drive into water. Turn around.', 'En el camino, nunca entre en el agua con el auto. Dé la vuelta.'],
      ['listen', 'Listen to the radio for road reports and open shelters.', 'Escuche en la radio el estado de las carreteras y qué refugios están abiertos.'],
      ['arrived', 'Tell the person outside the area that you have arrived.', 'Avise a la persona de fuera de la zona de que han llegado.'],
      ['home', 'Go home only when officials say that it is safe.', 'Vuelvan a casa solo cuando las autoridades digan que es seguro.']
    ]),

  list('check-inside', ['Staying inside', 'Quedarse adentro'],
    ['Something outside is dangerous, and officials say to stay where you are.', 'Afuera hay un peligro y las autoridades piden quedarse donde están.'],
    ['checklist', 'lista', 'shelter', 'lockdown', 'refugio', 'adentro'],
    ['shelter-in-place', 'fire', 'check-after'],
    ['ready-shelter', 'ready-public'],
    [
      ['in', 'Bring everybody and the pets inside, and lock the doors.', 'Metan a todos y a las mascotas y cierren las puertas con seguro.'],
      ['close', 'Close the windows, the air vents and the fireplace damper.', 'Cierre las ventanas, las rejillas de ventilación y el tiro de la chimenea.'],
      ['air', 'Turn off fans, air conditioning and forced-air heating.', 'Apague los ventiladores, el aire acondicionado y la calefacción de aire forzado.'],
      ['room', 'Go into an inner room with few or no windows. Take the emergency kit and a radio.', 'Vayan a un cuarto interior con pocas ventanas o ninguna. Lleven el equipo de emergencia y una radio.'],
      ['news', 'Listen to what officials say, and do that.', 'Escuche lo que digan las autoridades y hágalo.']
    ],
    [
      ['seal', 'Bad air or chemicals outside: tape around doors, windows and vents, and put wet towels at the bottom of the doors. This is only for a while.', 'Aire contaminado o químicos afuera: selle con cinta puertas, ventanas y rejillas, y ponga toallas mojadas bajo las puertas. Es solo por un rato.'],
      ['lockdown', 'Danger from people: lock and block the door, close the blinds, turn off the lights, and keep silent.', 'Peligro por personas: cierre y bloquee la puerta, baje las persianas, apague las luces y guarde silencio.'],
      ['headcount', 'Account for everyone. Who isn’t here?', 'Confirme que estén todos. ¿Quién falta?'],
      ['group', 'Tell your group that you are staying inside.', 'Avise a su grupo de que se quedan adentro.']
    ],
    [
      ['out', 'Go out only when officials say that it is safe.', 'Salgan solo cuando las autoridades digan que es seguro.'],
      DONE_AFTER
    ]),

  list('check-car', ['Getting the car ready', 'Preparar el auto'],
    ['Before a trip or a storm, and what to know on the road.', 'Antes de un viaje o una tormenta, y lo que hay que saber en la carretera.'],
    ['checklist', 'lista', 'car', 'vehicle', 'auto', 'carro'],
    ['check-leave', 'winter', 'flood'],
    ['ready-evacuation', 'ready-car', 'ready-winter', 'ready-kit'],
    [
      ['fuel', 'Fill the tank. Keep it at least half full all the time, because gas stations may be closed or without power.', 'Llene el tanque. Manténgalo siempre al menos por la mitad, porque las gasolineras pueden estar cerradas o sin luz.'],
      ['kit', 'Put these into the car: jumper cables, flares or a reflective triangle, ice scraper, phone charger, blanket, map, and cat litter or sand for traction.', 'Lleve en el auto: cables de arranque, bengalas o un triángulo reflector, raspador de hielo, cargador de teléfono, cobija, mapa y arena para gatos o arena para dar tracción.'],
      ['food', 'Add water, food that keeps, a flashlight with batteries and a first-aid kit.', 'Añada agua, comida que no se eche a perder, una linterna con pilas y un botiquín.'],
      ['forecast', 'Listen to the forecast and the road reports. In bad weather, drive only if you have to.', 'Escuche el pronóstico y el estado de las carreteras. Con mal tiempo, conduzca solo si es necesario.']
    ],
    [
      ['lights', 'Check the lights, the hazard lights, the wipers and the washer fluid.', 'Revise las luces, las intermitentes, los limpiaparabrisas y el líquido del parabrisas.'],
      ['tires', 'Look at the tread of the tires. For winter, take good winter tires.', 'Mire el dibujo de las llantas. En invierno, use buenas llantas de invierno.'],
      ['tell', 'Tell somebody which way you drive and when you will be there.', 'Diga a alguien por dónde va a ir y cuándo llegará.'],
      ['map-saved', 'Look at the way on a map, and take a paper map along.', 'Mire la ruta en un mapa y lleve un mapa de papel.']
    ],
    [
      ['water', 'On the road: never drive through water. 15 centimeters (6 inches) can make a car lose control, and 30 (a foot) float many cars.', 'En la carretera: nunca cruce agua con el auto. 15 centímetros (6 pulgadas) pueden hacer que pierda el control, y con 30 (un pie) flotan muchos autos.'],
      ['line', 'A power line fell on the car? Stay inside until a trained person has removed it.', '¿Cayó un cable eléctrico sobre el auto? Quédese dentro hasta que una persona capacitada lo quite.'],
      ['cruise', 'No cruise control on wet, icy or snowy roads.', 'No use el control de crucero en carreteras mojadas, con hielo o con nieve.'],
      ['stuck', 'Stuck in the snow: pull off the road, turn on the hazard lights, stay in the car and call for help.', 'Atascado en la nieve: apártese de la carretera, encienda las intermitentes, quédese en el auto y pida ayuda.'],
      ['mechanic', 'Let a mechanic check antifreeze, battery, brakes, exhaust, filters, heater, oil and thermostat.', 'Pida a un mecánico que revise anticongelante, batería, frenos, escape, filtros, calefacción, aceite y termostato.']
    ]),

  list('check-pets', ['Getting the pets ready', 'Preparar a las mascotas'],
    ['What they need if you stay, and what to grab if you leave.', 'Lo que necesitan si se quedan y lo que hay que llevar si se van.'],
    ['checklist', 'lista', 'pets', 'dog', 'cat', 'mascotas', 'perro', 'gato'],
    ['check-leave', 'family-plan'],
    ['ready-pets', 'ready-evacuation'],
    [
      ['inside', 'Bring them inside at the first sign of a storm or another danger.', 'Métalas en casa a la primera señal de tormenta u otro peligro.'],
      ['collar', 'Put on each collar with an ID tag that has your phone number.', 'Póngales collar con una placa que tenga su número de teléfono.'],
      ['kit', 'Pack food, water, bowls, medicine, a leash, the carrier, and a photo of you together.', 'Prepare comida, agua, platos, medicinas, una correa, la transportadora y una foto de ustedes juntos.'],
      ['together', 'If you leave, take them with you.', 'Si se van, llévenselas.']
    ],
    [
      ['where', 'Find a place that takes pets. Many shelters and hotels take only service animals.', 'Busque un lugar que acepte mascotas. Muchos refugios y hoteles solo aceptan animales de servicio.'],
      ['papers', 'Put the vet’s records and a list of their medicine into a waterproof bag.', 'Guarde en una bolsa impermeable los papeles del veterinario y la lista de sus medicinas.'],
      ['clean', 'Add litter, paper towels and trash bags.', 'Añada arena, toallas de papel y bolsas de basura.'],
      ['count', 'Count their food and water. They need enough for several days.', 'Cuente su comida y su agua. Necesitan para varios días.']
    ],
    [
      ['carrier', 'Leave the carrier open at home, with a blanket and treats in it, so that they know it.', 'Deje la transportadora abierta en casa, con una cobija y premios, para que la conozcan.'],
      ['hide', 'Remember where they hide, to find them quickly.', 'Recuerde dónde se esconden para encontrarlas pronto.'],
      ['buddy', 'Ask a neighbor to take care of them when you aren’t home.', 'Pida a un vecino que las cuide cuando usted no esté.'],
      ['chip', 'Get them a microchip, and keep your address and phone number for it up to date.', 'Póngales un microchip y mantenga al día su dirección y su teléfono.']
    ]),

  list('check-charging', ['Charging batteries', 'Cargar baterías'],
    ['First what matters most, and without starting a fire.', 'Primero lo más importante, y sin provocar un incendio.'],
    ['checklist', 'lista', 'battery', 'charge', 'batería', 'cargar'],
    ['phone-battery', 'power-outage', 'check-solar'],
    ['usfa-lithium', 'usfa-batteries', 'cdc-co'],
    [
      ['first', 'Charge in this order: medical devices, phones, the Mini’s battery, radios, lamps.', 'Cargue en este orden: aparatos médicos, teléfonos, la batería de la Mini, radios, lámparas.'],
      ['charger', 'Use the charger and the cable that belong to the device, or certified ones.', 'Use el cargador y el cable del aparato, u otros certificados.'],
      ['surface', 'Charge on a hard, flat surface. Nothing goes on top, and nothing that burns goes next to it.', 'Cargue sobre una superficie dura y plana. No ponga nada encima ni cosas que puedan arder al lado.'],
      ['stop', 'Stop using a battery that smells, changes its color or shape, gets too hot, leaks or makes odd noises.', 'Deje de usar una batería que huela, cambie de color o de forma, se caliente demasiado, tenga fugas o haga ruidos raros.']
    ],
    [
      ['cold', 'Don’t charge below 0°C (32°F) or above 40°C (105°F).', 'No cargue a menos de 0 °C (32 °F) ni a más de 40 °C (105 °F).'],
      ['sun', 'Keep batteries out of the sun and out of hot cars, also while they charge.', 'Mantenga las baterías fuera del sol y de autos calientes, también mientras cargan.'],
      ['wet', 'Don’t charge a battery that got wet. It can fail days later.', 'No cargue una batería que se haya mojado. Puede fallar días después.'],
      ['near', 'Stay near while something charges, and keep big batteries away from the way out.', 'Quédese cerca mientras algo carga y no ponga baterías grandes junto a la salida.'],
      ['car', 'Charging in the car: never run the engine in a garage, even with the door open.', 'Si carga en el auto: nunca deje el motor encendido en un garaje, aunque la puerta esté abierta.'],
      ['write', 'Write down the big battery’s charge and what it runs.', 'Anote cuánta carga tiene la batería grande y qué alimenta.']
    ],
    [
      ['test', 'Look at the batteries of flashlights and radios from time to time, and try them.', 'Revise de vez en cuando las pilas de linternas y radios y pruébelas.'],
      ['recycle', 'Take old lithium batteries to a recycling point. Never put them into the trash.', 'Lleve las baterías de litio viejas a un punto de reciclaje. Nunca las tire a la basura.'],
      ['store', 'Keep spare batteries at room temperature, away from anything that can burn.', 'Guarde las baterías de repuesto a temperatura ambiente, lejos de todo lo que pueda arder.']
    ]),

  list('check-solar', ['Setting up solar panels', 'Instalar paneles solares'],
    ['For folding or portable panels and a power station. Panels on a roof belong to an electrician.', 'Para paneles plegables o portátiles y una estación de energía. Los paneles de techo son cosa de un electricista.'],
    ['checklist', 'lista', 'solar', 'panel', 'sun', 'sol'],
    ['check-charging', 'generator-co'],
    ['cdc-lightning', 'osha-solar', 'ontario-solar', 'osha-cords', 'usfa-batteries', 'usfa-lithium', 'ready-evacuation'],
    [
      ['weather', 'Thunder? Leave the panels, and go inside.', '¿Truenos? Deje los paneles y entre.'],
      ['lines', 'Look up first. Stay at least 3 meters (10 feet) away from overhead power lines, also with the panels and with poles.', 'Primero mire hacia arriba. Manténgase a 3 metros (10 pies) o más de los cables eléctricos aéreos, también con los paneles y los postes.'],
      ['light', 'A panel makes electricity whenever light falls on it, even on a dark day. Nothing turns it off, so never touch bare contacts.', 'Un panel produce electricidad siempre que le da la luz, incluso en un día oscuro. No se puede apagar, así que nunca toque contactos sin protección.'],
      ['manual', 'Read in the manuals which panels fit your power station, how many of them, and in which order to connect them. Stay below the volts and amps that it allows.', 'Lea en los manuales qué paneles sirven para su estación, cuántos y en qué orden se conectan. No pase de los voltios y amperios que admite.'],
      ['cables', 'Look at cables and plugs. Don’t use damaged ones, and don’t plug anything in with wet hands.', 'Revise cables y enchufes. No use los dañados y no enchufe nada con las manos mojadas.']
    ],
    [
      ['place', 'Put the panels where no shadow falls on them, and turn them toward the sun again every few hours.', 'Ponga los paneles donde no les dé la sombra y vuelva a orientarlos al sol cada pocas horas.'],
      ['shade', 'Put the power station itself into the shade, dry, with air around it.', 'Ponga la estación de energía a la sombra, seca y con aire alrededor.'],
      ['wind', 'Fasten the panels or weigh them down, and lay the cables so that nobody trips.', 'Sujete los paneles o póngales peso, y tienda los cables de modo que nadie tropiece.'],
      ['house', 'Never connect a power station to the wiring of the house yourself. That needs an electrician, just as with a generator.', 'Nunca conecte usted mismo una estación de energía a la instalación de la casa. Para eso hace falta un electricista, igual que con un generador.'],
      ['write', 'Write down what comes in from the sun.', 'Anote cuánta energía entra del sol.']
    ],
    [
      ['evening', 'Take the panels in before rain, wind or the night, as their manual says.', 'Guarde los paneles antes de la lluvia, el viento o la noche, según diga su manual.'],
      ['broken', 'Don’t use a panel with broken glass or bare wires. Stay away from it.', 'No use un panel con el vidrio roto o cables pelados. Aléjese de él.']
    ]),

  list('check-after', ['Back to normal', 'Volver a la normalidad'],
    ['It seems to be over. What to check, what to put away, and what to buy again.', 'Parece que ya pasó. Qué revisar, qué guardar y qué volver a comprar.'],
    ['checklist', 'lista', 'after', 'recovery', 'normal', 'después'],
    ['kit', 'family-plan', 'check-charging'],
    ['ready-flood', 'ready-after', 'ready-evacuation', 'ready-power', 'fda-food-outage', 'ready-kit'],
    [
      ['safe', 'Is everybody back and safe? Tell the people who worried.', '¿Han vuelto todos y están bien? Avise a quienes estaban preocupados.'],
      ['really', 'Make sure that it is really over: officials say so.', 'Asegúrese de que de verdad pasó: que lo digan las autoridades.'],
      ['lines', 'Stay away from damaged buildings and from power lines that are down.', 'Aléjese de edificios dañados y de cables eléctricos caídos.'],
      ['food', 'Go through the refrigerator and the freezer. When in doubt, throw it out.', 'Revise el refrigerador y el congelador. Si tiene dudas, tírelo.']
    ],
    [
      ['photos', 'Take photos of all damage before you clean up, and call the insurance. Keep the receipts.', 'Tome fotos de todos los daños antes de limpiar y llame al seguro. Guarde los recibos.'],
      ['clean', 'Clean up with heavy gloves, protective clothing and boots. Turn off the electricity first, if it is safe to do so.', 'Limpie con guantes gruesos, ropa protectora y botas. Primero corte la electricidad, si puede hacerlo sin peligro.'],
      ['neighbors', 'Look in on the neighbors.', 'Pase a ver a los vecinos.'],
      ['mini', 'Is the Mini yours? Switch it back to its usual power mode, take down old notices and save its settings.', '¿La Mini es suya? Póngala otra vez en su modo de energía habitual, quite los avisos viejos y guarde sus ajustes.']
    ],
    [
      ['supplies', 'Count the supplies, buy what is missing, and look at the dates.', 'Cuente las provisiones, compre lo que falte y revise las fechas.'],
      ['charge', 'Charge the big battery, lamps and radios again.', 'Vuelva a cargar la batería grande, las lámparas y las radios.'],
      ['learned', 'What went well, and what was missing? Write it down for next time.', '¿Qué salió bien y qué faltó? Anótelo para la próxima vez.']
    ])
];
