/* Life Raft Mini: water, food, power, shelter, messages, plans and tables. [English, Spanish] */
'use strict';
module.exports = [
  // ---------------------------------------------------------------- Water
  {
    id: 'water-safe', section: 'water', shortcut: ['Safe water', 'Agua segura'],
    title: ['Make water safe to drink', 'Agua segura para beber'],
    summary: ['Boil it. If you can’t, use plain bleach.', 'Hiérvala. Si no puede, use cloro sin aroma.'],
    keywords: ['boil', 'hervir', 'bleach', 'cloro', 'drink', 'beber', 'filter', 'filtro', 'clean water', 'agua limpia'],
    blocks: [
      ['warning', 'Boiling, bleach and filters do not remove fuel, toxic chemicals or radioactive material. Don’t drink such water. Use bottled water.', 'Hervir, usar cloro o filtrar no elimina combustible, químicos tóxicos ni material radiactivo. No beba esa agua. Use agua embotellada.'],
      ['heading', 'Boil', 'Hervir'],
      ['steps',
        ['Is the water cloudy? Let it settle, or pour it through a clean cloth, a paper towel or a coffee filter.', '¿El agua está turbia? Déjela reposar o pásela por una tela limpia, una toalla de papel o un filtro de café.', 'strain'],
        ['Bring it to a rolling boil for 1 minute. Above 6,500 feet (2,000 meters), boil it for 3 minutes.', 'Hiérvala a borbotones durante 1 minuto. A más de 6,500 pies (2,000 metros) de altura, hiérvala 3 minutos.', 'boil'],
        ['Let it cool. Keep it in a clean container with a tight cover.', 'Déjela enfriar. Guárdela en un recipiente limpio y bien tapado.']
      ],
      ['heading', 'Can’t boil? Use bleach', '¿No puede hervirla? Use cloro'],
      ['text', 'Use household bleach without scent, with 5% to 9% sodium hypochlorite. Follow the label if it has instructions for water.', 'Use cloro de uso doméstico sin aroma, con 5% a 9% de hipoclorito de sodio. Siga la etiqueta si tiene instrucciones para el agua.'],
      ['table', ['Clear water', 'Agua clara'], ['Drops', 'Gotas'], ['Or', 'O'],
        [['1 quart or liter', '1 litro (o cuarto)'], ['2', '2'], ['0.1 ml', '0.1 ml']],
        [['1 gallon', '1 galón'], ['8', '8'], ['0.5 ml', '0.5 ml']],
        [['5 gallons', '5 galones'], ['40', '40'], ['2.5 ml (½ teaspoon)', '2.5 ml (½ cucharadita)']]
      ],
      ['steps',
        ['Cloudy, colored or very cold water needs double the amount.', 'El agua turbia, con color o muy fría necesita el doble.'],
        ['Stir well and wait at least 30 minutes before you drink it.', 'Mezcle bien y espere al menos 30 minutos antes de beberla.', 'wait']
      ]
    ],
    related: ['water-store', 'water-advisory'],
    sources: ['cdc-water']
  },
  {
    id: 'water-advisory', section: 'water',
    title: ['Water advisories: what they mean', 'Avisos sobre el agua: qué significan'],
    summary: ['Boil, do not drink, or do not use.', 'Hervir, no beber o no usar.'],
    keywords: ['advisory', 'aviso', 'boil', 'hervir', 'tap', 'grifo', 'utility', 'empresa de agua'],
    blocks: [
      ['heading', 'Boil-water advisory', 'Aviso de hervir el agua'],
      ['text', 'There may be germs in the water. Use bottled water, or boil tap water before you drink, cook, make ice or brush your teeth.', 'Puede haber microbios en el agua. Use agua embotellada o hierva el agua del grifo antes de beber, cocinar, hacer hielo o cepillarse los dientes.'],
      ['heading', 'Do-not-drink advisory', 'Aviso de no beber el agua'],
      ['text', 'There may be chemicals or toxins in the water. Boiling does not make it safe. Use only bottled water to drink, cook and brush your teeth.', 'Puede haber químicos o toxinas en el agua. Hervirla no la hace segura. Use solo agua embotellada para beber, cocinar y cepillarse los dientes.'],
      ['heading', 'Do-not-use advisory', 'Aviso de no usar el agua'],
      ['warning', 'Don’t use tap water for anything. Any contact with it could be dangerous.', 'No use el agua del grifo para nada. Cualquier contacto con ella podría ser peligroso.']
    ],
    related: ['water-safe'],
    sources: ['cdc-advisories']
  },
  {
    id: 'water-store', section: 'water',
    title: ['Store water', 'Guardar agua'],
    summary: ['At least 1 gallon for each person and day.', 'Al menos 1 galón por persona y por día.'],
    keywords: ['store', 'guardar', 'container', 'recipiente', 'gallon', 'galón', 'supply', 'reserva'],
    blocks: [
      ['steps',
        ['Keep at least 1 gallon (about 4 liters) for each person and each day, for 3 days. Two weeks is better.', 'Guarde al menos 1 galón (unos 4 litros) por persona y por día, para 3 días. Dos semanas es mejor.'],
        ['Store more for pregnant women, sick people, pets and hot weather.', 'Guarde más para mujeres embarazadas, personas enfermas, mascotas y clima caluroso.'],
        ['Use food-grade containers with a tight cap. Not glass, and never one that held bleach, pesticides or other toxic chemicals.', 'Use recipientes para alimentos con tapa hermética. Que no sean de vidrio ni hayan tenido cloro, pesticidas u otros químicos tóxicos.'],
        ['Write “drinking water” and the date on it. Keep it cool, 50 to 70 °F (10 to 21 °C), and out of the sun.', 'Escriba «agua potable» y la fecha. Guárdela en un lugar fresco, de 50 a 70 °F (10 a 21 °C), y sin sol.'],
        ['Replace water that you filled yourself every 6 months.', 'Cambie cada 6 meses el agua que usted mismo envasó.']
      ],
      ['heading', 'Clean a container first', 'Limpie primero el recipiente'],
      ['steps',
        ['Wash it with soap and rinse it well.', 'Lávelo con jabón y enjuáguelo bien.'],
        ['Mix 1 teaspoon of plain bleach into 1 quart (liter) of water. Close it, shake it, and let it touch the whole inside.', 'Mezcle 1 cucharadita de cloro sin aroma en 1 litro (cuarto) de agua. Ciérrelo, agítelo y deje que toque todo el interior.'],
        ['Wait at least 30 seconds, pour it out and let the container dry. Then fill it.', 'Espere al menos 30 segundos, vacíelo y deje que se seque. Luego llénelo.']
      ]
    ],
    related: ['water-safe', 'kit'],
    sources: ['cdc-store']
  },
  // ---------------------------------------------------------------- Food
  {
    id: 'food-outage', section: 'food',
    title: ['Food when the power is out', 'Alimentos durante un apagón'],
    summary: ['Refrigerator 4 hours, full freezer 48 hours.', 'Refrigerador 4 horas, congelador lleno 48 horas.'],
    keywords: ['refrigerator', 'refrigerador', 'freezer', 'congelador', 'fridge', 'spoiled', 'dañado', 'meat', 'carne', 'milk', 'leche'],
    blocks: [
      ['table', ['With the door closed', 'Con la puerta cerrada'], ['Safe for up to', 'Segura hasta'],
        [['Refrigerator', 'Refrigerador'], ['4 hours', '4 horas']],
        [['Full freezer', 'Congelador lleno'], ['48 hours', '48 horas']],
        [['Half-full freezer', 'Congelador medio lleno'], ['24 hours', '24 horas']]
      ],
      ['steps',
        ['Keep the doors closed. Use a cooler with ice if the outage lasts longer.', 'No abra las puertas. Use una hielera con hielo si el apagón dura más.', 'fridge-closed'],
        ['After 4 hours without power or ice, throw out meat, fish, eggs, milk, leftovers and cut fruit and vegetables.', 'Después de 4 horas sin electricidad ni hielo, deseche carne, pescado, huevos, leche, sobras y frutas y verduras cortadas.'],
        ['Food that still has ice crystals, or is at 40 °F (4 °C) or colder, can be cooked or frozen again.', 'La comida que aún tiene cristales de hielo, o que está a 40 °F (4 °C) o menos, se puede cocinar o volver a congelar.'],
        ['Never taste food to find out if it is safe. When in doubt, throw it out.', 'Nunca pruebe la comida para saber si es segura. Si tiene dudas, deséchela.']
      ],
      ['heading', 'After a flood', 'Después de una inundación'],
      ['text', 'Throw out wooden cutting boards, baby bottle nipples and pacifiers that touched flood water.', 'Deseche tablas de cortar de madera, chupones y tetinas de biberón que hayan tocado agua de inundación.']
    ],
    related: ['power-outage'],
    sources: ['cdc-food', 'ready-power']
  },
  {
    id: 'food-store', section: 'food',
    title: ['Food to keep at home', 'Alimentos para tener en casa'],
    summary: ['For several days, without cooking.', 'Para varios días, sin cocinar.'],
    keywords: ['food', 'comida', 'pantry', 'despensa', 'cans', 'latas', 'supply', 'reserva', 'baby', 'bebé', 'pet', 'mascota'],
    blocks: [
      ['list',
        ['Food that doesn’t spoil, for several days', 'Alimentos que no se dañan, para varios días'],
        ['A can opener that works by hand', 'Un abrelatas manual'],
        ['Formula, bottles and diapers for a baby', 'Fórmula, biberones y pañales para un bebé'],
        ['Food and extra water for pets', 'Comida y agua adicional para mascotas'],
        ['Cups, plates and utensils', 'Vasos, platos y cubiertos']
      ],
      ['text', 'Keep cans cool and dry. Keep boxed food in closed plastic or metal containers. Replace what is out of date, and look at your needs once a year.', 'Guarde las latas en un lugar fresco y seco. Guarde los alimentos en caja en recipientes cerrados de plástico o metal. Cambie lo vencido y revise lo que necesita una vez al año.']
    ],
    related: ['kit', 'water-store'],
    sources: ['ready-kit']
  },
  // ---------------------------------------------------------------- Power
  {
    id: 'power-outage', section: 'power', shortcut: ['Power is out', 'No hay luz'],
    title: ['The power is out', 'No hay luz'],
    summary: ['Food, light, medicine and heat.', 'Alimentos, luz, medicinas y calor.'],
    keywords: ['power', 'electricity', 'luz', 'apagón', 'outage', 'medicine', 'medicina', 'candle', 'vela', 'flashlight', 'linterna'],
    blocks: [
      ['warning', 'Never heat your home with a gas stove or an oven. Use generators, camp stoves and charcoal grills only outdoors.', 'Nunca caliente su casa con una estufa de gas ni con el horno. Use generadores, estufas de campamento y parrillas de carbón solo afuera.'],
      ['steps',
        ['Keep the refrigerator and the freezer closed.', 'No abra el refrigerador ni el congelador.', 'fridge-closed'],
        ['Unplug appliances and electronics. The power can come back with a surge.', 'Desenchufe los aparatos eléctricos. La electricidad puede volver con una subida de tensión.'],
        ['Use flashlights for light.', 'Alúmbrese con linternas.'],
        ['Does somebody need power for a medical device or a cold medicine? Call the doctor or the pharmacy about a plan.', '¿Alguien necesita electricidad para un equipo médico o una medicina refrigerada? Llame al médico o a la farmacia para tener un plan.'],
        ['Too hot or too cold at home? Go to a place in the community that has power.', '¿Hace demasiado calor o frío en casa? Vaya a un lugar de la comunidad que tenga electricidad.']
      ],
      ['heading', 'When the power is back', 'Cuando vuelva la luz'],
      ['steps',
        ['Throw out food that was at 40 °F (4 °C) or warmer for 2 hours or more, or that looks or smells odd.', 'Deseche la comida que estuvo a 40 °F (4 °C) o más durante 2 horas o más, o que se vea o huela raro.'],
        ['Was it out for more than a day? Throw out medicine that must stay cold, unless its label says something else. Ask a doctor or pharmacist for a new supply.', '¿Duró más de un día? Deseche las medicinas que deben estar frías, a menos que la etiqueta diga otra cosa. Pida nuevas a un médico o farmacéutico.']
      ]
    ],
    related: ['food-outage', 'generator-co', 'phone-battery'],
    sources: ['ready-power']
  },
  {
    id: 'generator-co', section: 'power',
    title: ['Generators and carbon monoxide', 'Generadores y monóxido de carbono'],
    summary: ['You can’t see or smell this gas, and it kills.', 'Este gas no se ve ni se huele, y mata.'],
    keywords: ['generator', 'generador', 'carbon monoxide', 'monóxido de carbono', 'co', 'grill', 'parrilla', 'heater', 'calentador', 'headache', 'dolor de cabeza'],
    blocks: [
      ['warning', 'Headache, dizziness, weakness, upset stomach, vomiting, chest pain or confusion near a generator, a grill or a heater? Everybody goes outside now. Then call {emergency}.', '¿Dolor de cabeza, mareo, debilidad, malestar de estómago, vómitos, dolor de pecho o confusión cerca de un generador, una parrilla o un calentador? Salgan todos ahora. Luego llame al {emergency}.'],
      ['steps',
        ['Run a generator only outdoors, more than 20 feet (6 meters) from windows, doors and vents.', 'Use el generador solo afuera, a más de 20 pies (6 metros) de ventanas, puertas y rejillas de ventilación.', 'generator-out'],
        ['Never in a home or a garage, not even with the doors and windows open.', 'Nunca dentro de una casa o un garaje, ni siquiera con las puertas y ventanas abiertas.', 'generator-no'],
        ['Never burn charcoal or use a camp stove indoors. Never run a car in an attached garage.', 'Nunca queme carbón ni use una estufa de campamento adentro. Nunca deje un auto encendido en un garaje unido a la casa.'],
        ['Put carbon monoxide detectors with batteries near every sleeping area.', 'Ponga detectores de monóxido de carbono con pilas cerca de cada lugar donde se duerme.'],
        ['Keep the generator dry. Let it cool before you add fuel. Never connect it to the wiring of the house.', 'Mantenga seco el generador. Deje que se enfríe antes de ponerle combustible. Nunca lo conecte a la instalación eléctrica de la casa.']
      ]
    ],
    related: ['power-outage', 'poison'],
    sources: ['cpsc-co', 'cdc-co', 'ready-power', 'ready-evacuation']
  },
  {
    id: 'phone-battery', section: 'power',
    title: ['Make your phone last', 'Que le dure el teléfono'],
    summary: ['Low power mode, and use it less.', 'Modo de bajo consumo y menos uso.'],
    keywords: ['phone', 'teléfono', 'battery', 'batería', 'charge', 'cargar', 'power bank'],
    blocks: [
      ['steps',
        ['Charge everything before bad weather comes.', 'Cargue todo antes de que llegue el mal tiempo.'],
        ['Switch on low power mode, and use the phone as little as you can.', 'Active el modo de bajo consumo y use el teléfono lo menos posible.'],
        ['Airplane mode saves more. Switch it off to call or to get messages.', 'El modo avión ahorra más. Desactívelo para llamar o recibir mensajes.'],
        ['Keep a power bank ready, and a charger in the car.', 'Tenga lista una batería externa y un cargador en el auto.']
      ],
      ['note', 'In airplane mode you can switch Wi-Fi back on to read this page.', 'En modo avión puede volver a activar el Wi-Fi para leer esta página.']
    ],
    related: ['messages', 'power-outage'],
    sources: ['ready-tech']
  },
  // ---------------------------------------------------------------- Shelter
  {
    id: 'fire', section: 'shelter',
    title: ['Fire at home', 'Incendio en casa'],
    summary: ['Get out, stay out, then call.', 'Salga, no vuelva a entrar y luego llame.'],
    keywords: ['fire', 'fuego', 'incendio', 'smoke', 'humo', 'escape', 'alarm', 'alarma'],
    blocks: [
      ['warning', 'You may have only 2 minutes. Get out, then call {emergency}.', 'Puede tener solo 2 minutos. Salga y luego llame al {emergency}.'],
      ['steps',
        ['Crawl low under the smoke.', 'Gatee por debajo del humo.', 'crawl'],
        ['Feel a door before you open it. Hot, or smoke around it? Keep it closed and use your second way out.', 'Toque la puerta antes de abrirla. ¿Está caliente o sale humo? Déjela cerrada y use la segunda salida.', 'feel-door'],
        ['Can’t reach somebody? Get out and tell {emergency} or the firefighters where they are.', '¿No puede llegar a alguien? Salga y diga al {emergency} o a los bomberos dónde está.'],
        ['Can’t get out? Close the door, cover vents and cracks, call for help and signal at a window.', '¿No puede salir? Cierre la puerta, tape rejillas y rendijas, pida ayuda y haga señas en una ventana.'],
        ['Clothes on fire? Stop, drop and roll.', '¿Se prende la ropa? Deténgase, tírese al suelo y ruede.', 'drop-roll']
      ],
      ['heading', 'Before', 'Antes'],
      ['list',
        ['A smoke alarm on every level of the home', 'Una alarma de humo en cada piso de la casa'],
        ['Two ways out of every room', 'Dos salidas de cada cuarto'],
        ['Practice the way out 2 times a year', 'Practicar la salida 2 veces al año']
      ]
    ],
    related: ['burns'],
    sources: ['ready-fire']
  },
  {
    id: 'tornado', section: 'shelter',
    title: ['Tornado', 'Tornado'],
    summary: ['Lowest floor, inside room, no windows.', 'Piso más bajo, cuarto interior, sin ventanas.'],
    keywords: ['tornado', 'storm', 'tormenta', 'wind', 'viento', 'basement', 'sótano'],
    blocks: [
      ['steps',
        ['Go now to a basement, or to a small inside room without windows on the lowest floor.', 'Vaya ahora a un sótano o a un cuarto interior pequeño y sin ventanas en el piso más bajo.'],
        ['Cover your head and neck with your arms. Put furniture or blankets around you.', 'Cúbrase la cabeza y el cuello con los brazos. Ponga muebles o mantas a su alrededor.', 'cover-head'],
        ['Keep listening to alerts.', 'Siga escuchando los avisos.']
      ],
      ['heading', 'In a car', 'En un auto'],
      ['text', 'No car is safe. Caught by wind and debris? Park, stay buckled, keep your head below the windows and cover it. Or lie in a spot lower than the road. Don’t shelter under a bridge.', 'Ningún auto es seguro. ¿Lo alcanzan el viento y los escombros? Estaciónese, quédese con el cinturón puesto, baje la cabeza por debajo de las ventanas y cúbrasela. O acuéstese en un lugar más bajo que la carretera. No se refugie debajo de un puente.'],
      ['heading', 'Afterward', 'Después'],
      ['text', 'Stay away from broken power lines. Wear thick shoes, long pants and gloves to clean up.', 'Aléjese de los cables eléctricos caídos. Use zapatos gruesos, pantalón largo y guantes para limpiar.']
    ],
    related: ['thunderstorm', 'shelter-in-place'],
    sources: ['ready-tornado']
  },
  {
    id: 'earthquake', section: 'shelter',
    title: ['Earthquake', 'Terremoto'],
    summary: ['Drop, cover and hold on.', 'Agáchese, cúbrase y sujétese.'],
    keywords: ['earthquake', 'terremoto', 'temblor', 'sismo', 'shaking', 'aftershock', 'réplica'],
    blocks: [
      ['steps',
        ['Drop to your hands and knees.', 'Agáchese y apóyese en manos y rodillas.'],
        ['Cover your head and neck with one arm. Crawl under a sturdy table, or next to an inside wall away from windows.', 'Cúbrase la cabeza y el cuello con un brazo. Métase debajo de una mesa resistente, o junto a una pared interior lejos de las ventanas.', 'under-table'],
        ['Hold on until the shaking stops.', 'Sujétese hasta que deje de temblar.']
      ],
      ['list',
        ['In bed: turn face down and cover your head and neck with a pillow.', 'En la cama: póngase boca abajo y cúbrase la cabeza y el cuello con una almohada.'],
        ['In a car: pull over, stop and set the parking brake.', 'En un auto: deténgase a un lado y ponga el freno de mano.'],
        ['Outdoors: go to an open place, away from buildings, trees and power lines.', 'Afuera: vaya a un lugar abierto, lejos de edificios, árboles y cables eléctricos.']
      ],
      ['heading', 'Afterward', 'Después'],
      ['steps',
        ['Expect more shaking. Drop, cover and hold on again.', 'Puede volver a temblar. Agáchese, cúbrase y sujétese otra vez.'],
        ['Leave a damaged building and don’t go back in.', 'Salga de un edificio dañado y no vuelva a entrar.'],
        ['Trapped? Send a text, or bang on a pipe or wall. Whistle instead of shouting.', '¿Está atrapado? Envíe un mensaje de texto o golpee un tubo o la pared. Use un silbato en vez de gritar.'],
        ['Near the coast? Go inland or to higher ground as soon as the shaking stops.', '¿Está cerca de la costa? Vaya tierra adentro o a un lugar alto en cuanto deje de temblar.']
      ]
    ],
    sources: ['ready-earthquake']
  },
  {
    id: 'flood', section: 'shelter',
    title: ['Flood', 'Inundación'],
    summary: ['Never walk or drive through flood water.', 'Nunca camine ni conduzca por agua de inundación.'],
    keywords: ['flood', 'inundación', 'water', 'agua', 'river', 'río', 'rain', 'lluvia', 'car', 'auto'],
    blocks: [
      ['warning', '6 inches (15 cm) of moving water can knock you down. 1 foot (30 cm) can carry a car away.', '6 pulgadas (15 cm) de agua en movimiento pueden tumbarlo. 1 pie (30 cm) puede arrastrar un auto.'],
      ['steps',
        ['Told to leave? Go right away. Otherwise go to higher ground or a higher floor.', '¿Le ordenan salir? Váyase de inmediato. Si no, vaya a un lugar alto o a un piso más alto.'],
        ['Don’t walk, swim or drive through the water. Stay off bridges over fast water. Never drive around a barrier.', 'No camine, nade ni conduzca por el agua. No cruce puentes sobre agua rápida. Nunca rodee una barrera.', 'no-water-drive'],
        ['Car trapped in fast water? Stay inside. If the water rises inside, climb onto the roof.', '¿El auto quedó atrapado en agua rápida? Quédese adentro. Si el agua sube adentro, suba al techo.', 'car-roof'],
        ['Trapped in a building? Go to the highest floor, but not into a closed attic.', '¿Está atrapado en un edificio? Vaya al piso más alto, pero no a un ático cerrado.']
      ],
      ['heading', 'Afterward', 'Después'],
      ['steps',
        ['Go home only when the authorities say it is safe.', 'Regrese solo cuando las autoridades digan que es seguro.'],
        ['Don’t touch electrical equipment that is wet or while you stand in water.', 'No toque equipos eléctricos mojados ni mientras esté parado en agua.'],
        ['Wear boots and heavy gloves. Watch out for snakes and other animals.', 'Use botas y guantes gruesos. Tenga cuidado con serpientes y otros animales.']
      ]
    ],
    related: ['evacuate', 'water-safe', 'food-outage'],
    sources: ['ready-flood']
  },
  {
    id: 'thunderstorm', section: 'shelter',
    title: ['Thunderstorm and lightning', 'Tormenta eléctrica y rayos'],
    summary: ['When you hear thunder, go indoors.', 'Cuando oiga truenos, entre.'],
    keywords: ['lightning', 'rayo', 'thunder', 'trueno', 'storm', 'tormenta'],
    blocks: [
      ['steps',
        ['Go into a building, or into a car with a roof.', 'Entre en un edificio o en un auto con techo.', 'go-inside'],
        ['Stay away from running water and from anything plugged into an outlet.', 'Aléjese del agua corriente y de todo lo que esté enchufado.'],
        ['Don’t drive through water on the road.', 'No conduzca por agua en la carretera.'],
        ['Afterward, stay away from fallen power lines and report them.', 'Después, aléjese de los cables eléctricos caídos e informe de ellos.']
      ]
    ],
    related: ['tornado', 'flood'],
    sources: ['ready-storm']
  },
  {
    id: 'winter', section: 'shelter',
    title: ['Winter storm', 'Tormenta de invierno'],
    summary: ['Stay inside, stay dry, heat safely.', 'Quédese adentro, seco y con calefacción segura.'],
    keywords: ['winter', 'invierno', 'snow', 'nieve', 'ice', 'hielo', 'cold', 'frío', 'heating', 'calefacción'],
    blocks: [
      ['warning', 'Never heat with a gas stove, an oven, a grill or a generator indoors.', 'Nunca se caliente adentro con una estufa de gas, un horno, una parrilla o un generador.'],
      ['steps',
        ['Stay off the roads. Trapped in a car? Stay inside it.', 'No salga a la carretera. ¿Quedó atrapado en el auto? Quédese adentro.'],
        ['Go outside only for a short time, in layers of warm clothes.', 'Salga solo por poco tiempo, con varias capas de ropa abrigada.'],
        ['Shovel snow slowly. It is hard work for the heart.', 'Quite la nieve despacio. Es un esfuerzo grande para el corazón.'],
        ['Older people, children, sick people and pets are at greater risk. Think of what each of them needs.', 'Las personas mayores, los niños, los enfermos y las mascotas corren más riesgo. Piense en lo que necesita cada uno.']
      ],
      ['text', 'Numb, white or grayish-yellow skin can be frostbite. A body temperature below 95 °F (35 °C) is an emergency.', 'La piel sin sensibilidad, blanca o amarillenta puede ser congelación. Una temperatura del cuerpo de menos de 95 °F (35 °C) es una emergencia.']
    ],
    related: ['cold', 'frostbite', 'generator-co'],
    sources: ['ready-winter']
  },
  {
    id: 'extreme-heat', section: 'shelter',
    title: ['Extreme heat', 'Calor extremo'],
    summary: ['Find a cool place and drink plenty.', 'Busque un lugar fresco y beba mucho.'],
    keywords: ['heat', 'calor', 'hot', 'summer', 'verano', 'air conditioning', 'aire acondicionado', 'fan', 'ventilador'],
    blocks: [
      ['warning', 'Never leave a person or a pet in a closed car on a warm day.', 'Nunca deje a una persona o una mascota en un auto cerrado en un día caluroso.'],
      ['steps',
        ['No air conditioning? Go to a cooling center or another cool public place. Don’t rely on a fan alone.', '¿No tiene aire acondicionado? Vaya a un centro de enfriamiento u otro lugar público fresco. No dependa solo de un ventilador.'],
        ['Take cool showers. Cover the windows. Use the oven less.', 'Tome duchas frescas. Cubra las ventanas. Use menos el horno.'],
        ['Drink plenty. Wear loose, light-colored clothes, and a hat outdoors.', 'Beba mucho. Use ropa suelta y de colores claros, y un sombrero afuera.'],
        ['No hard work outdoors in the middle of the day.', 'Nada de trabajo pesado afuera a mediodía.'],
        ['Look in on older people, neighbors and pets.', 'Visite a las personas mayores y a los vecinos, y cuide a las mascotas.']
      ]
    ],
    related: ['heat', 'water-store'],
    sources: ['ready-heat']
  },
  {
    id: 'shelter-in-place', section: 'shelter',
    title: ['Stay inside: bad air outside', 'Quedarse adentro: aire peligroso afuera'],
    summary: ['When the authorities say the air is dangerous.', 'Cuando las autoridades dicen que el aire es peligroso.'],
    keywords: ['chemical', 'químico', 'smoke', 'humo', 'air', 'aire', 'seal', 'sellar', 'shelter in place', 'refugiarse'],
    blocks: [
      ['steps',
        ['Bring everybody and the pets inside. Lock the doors. Close windows, air vents and the fireplace damper.', 'Entre con todos y con las mascotas. Cierre las puertas con llave. Cierre ventanas, rejillas de aire y el tiro de la chimenea.'],
        ['Turn off fans, air conditioning and forced-air heating.', 'Apague ventiladores, aire acondicionado y calefacción de aire.'],
        ['Take your emergency kit into an inside room with few windows.', 'Lleve su kit de emergencia a un cuarto interior con pocas ventanas.'],
        ['Told to seal the room? Use plastic sheeting and duct tape. It is only for a short time.', '¿Le indican sellar el cuarto? Use láminas de plástico y cinta adhesiva. Es solo por poco tiempo.', 'seal-window'],
        ['Follow the local news, and do what the authorities say.', 'Siga las noticias locales y haga lo que digan las autoridades.']
      ]
    ],
    related: ['evacuate', 'kit'],
    sources: ['ready-shelter']
  },
  {
    id: 'evacuate', section: 'shelter',
    title: ['Leave home (evacuate)', 'Salir de casa (evacuar)'],
    summary: ['Leave early, and take your kit.', 'Salga temprano y lleve su kit.'],
    keywords: ['evacuate', 'evacuar', 'leave', 'salir', 'shelter', 'refugio', 'route', 'ruta', 'go bag'],
    blocks: [
      ['steps',
        ['Told to leave? Leave early enough to miss the bad weather.', '¿Le ordenan salir? Salga con tiempo para evitar el mal tiempo.'],
        ['Take your kit, medicines, documents, chargers and pets.', 'Lleve su kit, medicinas, documentos, cargadores y mascotas.', 'go-bag'],
        ['Wear sturdy shoes, long pants and long sleeves.', 'Use zapatos resistentes, pantalón largo y manga larga.'],
        ['Unplug electrical equipment, but not the refrigerator and freezer, unless there is a risk of flooding.', 'Desenchufe los aparatos eléctricos, menos el refrigerador y el congelador, a menos que haya riesgo de inundación.'],
        ['Shut off water, gas and electricity only if you are told to.', 'Cierre el agua, el gas y la electricidad solo si se lo indican.'],
        ['Lock the house. Leave a note that says when you left and where you went.', 'Cierre la casa con llave. Deje una nota que diga cuándo salió y adónde fue.'],
        ['Take the recommended roads, not shortcuts. Stay away from water on the road and fallen power lines.', 'Use las rutas recomendadas, no atajos. Aléjese del agua en la carretera y de los cables caídos.']
      ],
      ['text', 'In the United States, text SHELTER and your ZIP code to 43362 to find an open shelter. Many shelters take service animals but no pets.', 'En Estados Unidos, envíe SHELTER y su código postal al 43362 para encontrar un refugio abierto. Muchos refugios aceptan animales de servicio, pero no mascotas.']
    ],
    related: ['kit', 'family-plan'],
    sources: ['ready-evacuation', 'ready-shelter']
  },
  // ---------------------------------------------------------------- Communication
  {
    id: 'messages', section: 'comms',
    title: ['Reach your family', 'Comuníquese con su familia'],
    summary: ['Text first. A text gets through more easily than a call.', 'Primero un mensaje de texto. Pasa más fácil que una llamada.'],
    keywords: ['text', 'mensaje', 'call', 'llamar', 'family', 'familia', 'contact', 'contacto', 'phone', 'teléfono'],
    blocks: [
      ['steps',
        ['Send text messages instead of calling. They need less of the network.', 'Envíe mensajes de texto en vez de llamar. Usan menos la red.', 'text'],
        ["Calls can fail when everybody calls at once.", 'Las llamadas pueden fallar cuando todos llaman a la vez.'],
        ['Tell one contact in another state where you are and where you are going.', 'Avise a un contacto en otro estado dónde está y adónde va.'],
        ['Can’t reach each other? Go to the meeting place you agreed on.', '¿No logran comunicarse? Vaya al punto de encuentro que acordaron.']
      ]
    ],
    related: ['family-plan', 'phone-battery', 'walkie-talkies'],
    sources: ['ready-tech', 'ready-evacuation', 'ready-plan']
  },
  {
    id: 'weather-radio', section: 'comms',
    title: ['Weather radio', 'Radio meteorológica'],
    summary: ['Seven channels with warnings, day and night.', 'Siete canales con avisos, de día y de noche.'],
    keywords: ['noaa', 'weather', 'clima', 'radio', 'frequency', 'frecuencia', 'warning', 'alerta', '162'],
    blocks: [
      ['text', 'NOAA Weather Radio covers the United States. Try all seven channels and keep the clearest one.', 'La radio meteorológica de NOAA cubre Estados Unidos. Pruebe los siete canales y quédese con el que mejor se oiga.'],
      ['table', ['Channel', 'Canal'], ['MHz', 'MHz'],
        [['1', '1'], ['162.400', '162.400']], [['2', '2'], ['162.425', '162.425']], [['3', '3'], ['162.450', '162.450']],
        [['4', '4'], ['162.475', '162.475']], [['5', '5'], ['162.500', '162.500']], [['6', '6'], ['162.525', '162.525']], [['7', '7'], ['162.550', '162.550']]
      ],
      ['note', 'The numbers 1 to 7 are only for this table. Radios count these channels in different ways, so go by the frequency.', 'Los números del 1 al 7 son solo para esta tabla. Cada radio numera estos canales de otra forma, así que guíese por la frecuencia.'],
      ['text', 'You need a radio with the weather band. A simple AM/FM radio can’t receive it.', 'Necesita una radio con banda meteorológica. Una radio AM/FM sencilla no la recibe.']
    ],
    sources: ['nws-radio']
  },
  {
    id: 'walkie-talkies', section: 'comms',
    title: ['Walkie-talkies (FRS)', 'Walkie-talkies (FRS)'],
    summary: ['Same channel, same code, no license.', 'Mismo canal, mismo código, sin licencia.'],
    keywords: ['walkie', 'frs', 'gmrs', 'radio', 'channel', 'canal', 'frequency', 'frecuencia'],
    blocks: [
      ['steps',
        ['The small walkie-talkies from a store (FRS) need no license in the United States.', 'Los walkie-talkies pequeños de tienda (FRS) no requieren licencia en Estados Unidos.'],
        ['Everybody needs the same channel and the same privacy code. Can’t hear each other? Turn the code off on every radio.', 'Todos necesitan el mismo canal y el mismo código de privacidad. ¿No se oyen? Desactiven el código en todas las radios.'],
        ['For distance, use channels 1 to 7 or 15 to 22. Channels 8 to 14 may only use half a watt.', 'Para llegar más lejos, use los canales 1 a 7 o 15 a 22. Los canales 8 a 14 solo pueden usar medio vatio.'],
        ['Anybody nearby can listen, also with a privacy code.', 'Cualquiera que esté cerca puede escuchar, también con un código de privacidad.']
      ],
      ['table', ['Channel', 'Canal'], ['MHz', 'MHz'], ['Channel', 'Canal'], ['MHz', 'MHz'],
        [['1', '1'], ['462.5625', '462.5625'], ['12', '12'], ['467.6625', '467.6625']],
        [['2', '2'], ['462.5875', '462.5875'], ['13', '13'], ['467.6875', '467.6875']],
        [['3', '3'], ['462.6125', '462.6125'], ['14', '14'], ['467.7125', '467.7125']],
        [['4', '4'], ['462.6375', '462.6375'], ['15', '15'], ['462.5500', '462.5500']],
        [['5', '5'], ['462.6625', '462.6625'], ['16', '16'], ['462.5750', '462.5750']],
        [['6', '6'], ['462.6875', '462.6875'], ['17', '17'], ['462.6000', '462.6000']],
        [['7', '7'], ['462.7125', '462.7125'], ['18', '18'], ['462.6250', '462.6250']],
        [['8', '8'], ['467.5625', '467.5625'], ['19', '19'], ['462.6500', '462.6500']],
        [['9', '9'], ['467.5875', '467.5875'], ['20', '20'], ['462.6750', '462.6750']],
        [['10', '10'], ['467.6125', '467.6125'], ['21', '21'], ['462.7000', '462.7000']],
        [['11', '11'], ['467.6375', '467.6375'], ['22', '22'], ['462.7250', '462.7250']]
      ]
    ],
    sources: ['fcc-95']
  },
  {
    id: 'cb-ham', section: 'comms',
    title: ['CB and ham radio', 'Banda civil (CB) y radioaficionados'],
    summary: ['Don’t count on somebody listening.', 'No cuente con que alguien escuche.'],
    keywords: ['cb', 'ham', 'radioaficionado', 'radio', 'channel 9', 'canal 9'],
    blocks: [
      ['list',
        ['Does any phone have a signal? Call {emergency} first.', '¿Algún teléfono tiene señal? Llame primero al {emergency}.'],
        ['CB radio needs no license. Channel 9 (27.065 MHz) is only for emergencies and for helping travelers.', 'La banda civil no requiere licencia. El canal 9 (27.065 MHz) es solo para emergencias y para ayudar a viajeros.'],
        ['Ham radio operators call each other on 146.520 and 446.000 MHz. Sending there takes a license.', 'Los radioaficionados se llaman en 146.520 y 446.000 MHz. Para transmitir ahí se necesita una licencia.']
      ]
    ],
    sources: ['fcc-95', 'fcc-97', 'arrl-bands']
  },
  // ---------------------------------------------------------------- Plans
  {
    id: 'kit', section: 'guides',
    title: ['Emergency kit', 'Kit de emergencia'],
    summary: ['What to keep in one or two bags.', 'Qué guardar en una o dos bolsas.'],
    keywords: ['kit', 'bag', 'bolsa', 'supplies', 'suministros', 'list', 'lista', 'flashlight', 'linterna', 'first aid kit', 'botiquín'],
    blocks: [
      ['heading', 'The basics', 'Lo básico'],
      ['list',
        ['Water: 1 gallon for each person and day, for several days', 'Agua: 1 galón por persona y por día, para varios días'],
        ['Food that doesn’t spoil, for several days, and a manual can opener', 'Alimentos que no se dañan, para varios días, y un abrelatas manual'],
        ['A radio with batteries or a crank, and a weather radio with an alarm', 'Una radio de pilas o de manivela, y una radio meteorológica con alarma'],
        ['Flashlight and extra batteries', 'Linterna y pilas de repuesto'],
        ['First aid kit', 'Botiquín de primeros auxilios'],
        ['Whistle, to call for help', 'Silbato, para pedir ayuda'],
        ['Dust mask, plastic sheeting, scissors and duct tape', 'Mascarilla contra el polvo, láminas de plástico, tijeras y cinta adhesiva'],
        ['Moist towelettes, garbage bags and plastic ties', 'Toallitas húmedas, bolsas de basura y precintos de plástico'],
        ['Wrench or pliers, to turn off utilities', 'Llave inglesa o alicates, para cerrar los servicios'],
        ['Local maps on paper', 'Mapas locales en papel'],
        ['Phone, chargers and a power bank', 'Teléfono, cargadores y una batería externa']
      ],
      ['heading', 'What your household needs', 'Lo que necesita su hogar'],
      ['list',
        ['Medicines and glasses', 'Medicinas y lentes'],
        ['Soap, hand sanitizer and hygiene items', 'Jabón, desinfectante para manos y artículos de higiene'],
        ['Formula, bottles and diapers', 'Fórmula, biberones y pañales'],
        ['Pet food and extra water', 'Comida y agua adicional para mascotas'],
        ['Cash and copies of important documents in a waterproof bag', 'Efectivo y copias de documentos importantes en una bolsa impermeable'],
        ['A blanket, a change of clothes and sturdy shoes for each person', 'Una manta, un cambio de ropa y zapatos resistentes por persona'],
        ['Paper, pencil, games and books for children', 'Papel, lápiz, juegos y libros para niños']
      ],
      ['note', 'Keep one kit at home, one at work and one in the car. Look through them once a year.', 'Tenga un kit en casa, uno en el trabajo y uno en el auto. Revíselos una vez al año.']
    ],
    related: ['water-store', 'food-store', 'family-plan'],
    sources: ['ready-kit']
  },
  {
    id: 'family-plan', section: 'guides',
    title: ['A plan for your household', 'Un plan para su hogar'],
    summary: ['Talk about it once, write it down, practice it.', 'Háblenlo una vez, escríbanlo y practíquenlo.'],
    keywords: ['plan', 'family', 'familia', 'meeting place', 'punto de encuentro', 'practice', 'practicar'],
    blocks: [
      ['steps',
        ['How will each of you get warnings?', '¿Cómo va a recibir cada uno los avisos?'],
        ['Where do you shelter at home, and how do you leave?', '¿Dónde se protegen en casa y por dónde salen?'],
        ['Where do you meet? Pick a place that everybody knows and finds easily.', '¿Dónde se encuentran? Elijan un lugar que todos conozcan y encuentren fácilmente.'],
        ['Who is your contact in another state?', '¿Quién es su contacto en otro estado?'],
        ['Who needs medicine, a device with power, or help to get around?', '¿Quién necesita medicinas, un equipo eléctrico o ayuda para moverse?'],
        ['Fill in a family emergency plan with everybody’s names and phone numbers.', 'Llenen un plan familiar de emergencia con los nombres y teléfonos de todos.'],
        ['Practice the plan together.', 'Practiquen el plan juntos.']
      ]
    ],
    related: ['kit', 'messages', 'evacuate'],
    sources: ['ready-plan', 'ready-evacuation', 'ready-power']
  },
  // ---------------------------------------------------------------- Reference
  {
    id: 'units', section: 'reference',
    title: ['Units: U.S. to metric', 'Unidades: de EE. UU. a métricas'],
    summary: ['Multiply the U.S. number by the factor.', 'Multiplique el número de EE. UU. por el factor.'],
    keywords: ['units', 'unidades', 'gallon', 'galón', 'liter', 'litro', 'miles', 'millas', 'fahrenheit', 'celsius', 'pound', 'libra'],
    blocks: [
      ['table', ['From', 'De'], ['Times', 'Por'], ['To', 'A'],
        [['miles', 'millas'], ['1.61', '1.61'], ['kilometers', 'kilómetros']],
        [['feet', 'pies'], ['30.48', '30.48'], ['centimeters', 'centímetros']],
        [['inches', 'pulgadas'], ['2.54', '2.54'], ['centimeters', 'centímetros']],
        [['gallons', 'galones'], ['3.79', '3.79'], ['liters', 'litros']],
        [['quarts', 'cuartos'], ['0.95', '0.95'], ['liters', 'litros']],
        [['fluid ounces', 'onzas líquidas'], ['29.57', '29.57'], ['milliliters', 'mililitros']],
        [['tablespoons', 'cucharadas'], ['14.79', '14.79'], ['milliliters', 'mililitros']],
        [['teaspoons', 'cucharaditas'], ['4.93', '4.93'], ['milliliters', 'mililitros']],
        [['pounds', 'libras'], ['0.45', '0.45'], ['kilograms', 'kilogramos']],
        [['ounces', 'onzas'], ['28.35', '28.35'], ['grams', 'gramos']]
      ],
      ['text', '°F to °C: subtract 32, then divide by 1.8.', 'De °F a °C: reste 32 y luego divida entre 1.8.']
    ],
    sources: ['nist-units']
  },
  {
    id: 'alphabet-morse', section: 'reference',
    title: ['Spelling alphabet and Morse', 'Alfabeto para deletrear y Morse'],
    summary: ['Spell a name by radio, or signal with light or sound.', 'Deletree un nombre por radio o haga señales con luz o sonido.'],
    keywords: ['alphabet', 'alfabeto', 'morse', 'phonetic', 'fonético', 'spell', 'deletrear', 'radio', 'signal', 'señal', 'sos'],
    blocks: [
      ['text', 'Say the word instead of the letter. In Morse, a dot is short and a dash is long.', 'Diga la palabra en lugar de la letra. En Morse, un punto es corto y una raya es larga.'],
      ['table', ['Letter', 'Letra'], ['Word', 'Palabra'], ['Morse', 'Morse'],
        [['A', 'A'], ['Alfa', 'Alfa'], ['• —', '• —']],
        [['B', 'B'], ['Bravo', 'Bravo'], ['— • • •', '— • • •']],
        [['C', 'C'], ['Charlie', 'Charlie'], ['— • — •', '— • — •']],
        [['D', 'D'], ['Delta', 'Delta'], ['— • •', '— • •']],
        [['E', 'E'], ['Echo', 'Echo'], ['•', '•']],
        [['F', 'F'], ['Foxtrot', 'Foxtrot'], ['• • — •', '• • — •']],
        [['G', 'G'], ['Golf', 'Golf'], ['— — •', '— — •']],
        [['H', 'H'], ['Hotel', 'Hotel'], ['• • • •', '• • • •']],
        [['I', 'I'], ['India', 'India'], ['• •', '• •']],
        [['J', 'J'], ['Juliett', 'Juliett'], ['• — — —', '• — — —']],
        [['K', 'K'], ['Kilo', 'Kilo'], ['— • —', '— • —']],
        [['L', 'L'], ['Lima', 'Lima'], ['• — • •', '• — • •']],
        [['M', 'M'], ['Mike', 'Mike'], ['— —', '— —']],
        [['N', 'N'], ['November', 'November'], ['— •', '— •']],
        [['O', 'O'], ['Oscar', 'Oscar'], ['— — —', '— — —']],
        [['P', 'P'], ['Papa', 'Papa'], ['• — — •', '• — — •']],
        [['Q', 'Q'], ['Quebec', 'Quebec'], ['— — • —', '— — • —']],
        [['R', 'R'], ['Romeo', 'Romeo'], ['• — •', '• — •']],
        [['S', 'S'], ['Sierra', 'Sierra'], ['• • •', '• • •']],
        [['T', 'T'], ['Tango', 'Tango'], ['—', '—']],
        [['U', 'U'], ['Uniform', 'Uniform'], ['• • —', '• • —']],
        [['V', 'V'], ['Victor', 'Victor'], ['• • • —', '• • • —']],
        [['W', 'W'], ['Whiskey', 'Whiskey'], ['• — —', '• — —']],
        [['X', 'X'], ['X-ray', 'X-ray'], ['— • • —', '— • • —']],
        [['Y', 'Y'], ['Yankee', 'Yankee'], ['— • — —', '— • — —']],
        [['Z', 'Z'], ['Zulu', 'Zulu'], ['— — • •', '— — • •']]
      ],
      ['table', ['Number', 'Número'], ['Morse', 'Morse'],
        [['1', '1'], ['• — — — —', '• — — — —']],
        [['2', '2'], ['• • — — —', '• • — — —']],
        [['3', '3'], ['• • • — —', '• • • — —']],
        [['4', '4'], ['• • • • —', '• • • • —']],
        [['5', '5'], ['• • • • •', '• • • • •']],
        [['6', '6'], ['— • • • •', '— • • • •']],
        [['7', '7'], ['— — • • •', '— — • • •']],
        [['8', '8'], ['— — — • •', '— — — • •']],
        [['9', '9'], ['— — — — •', '— — — — •']],
        [['0', '0'], ['— — — — —', '— — — — —']]
      ]
    ],
    sources: ['faa-alphabet']
  }
];
