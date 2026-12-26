/* Life Raft Mini: first aid guides. [English, Spanish]. {emergency} becomes the number of the owner's region. */
'use strict';
const FA = 'first_aid';
module.exports = [
  {
    id: 'cpr-adult', section: FA, shortcut: ['CPR', 'RCP'],
    title: ['CPR: teen or adult', 'RCP: adolescente o adulto'],
    summary: ["For somebody who doesn't answer and doesn't breathe normally.", 'Para alguien que no responde y no respira con normalidad.'],
    keywords: ['cpr', 'rcp', 'heart', 'corazón', 'not breathing', 'no respira', 'aed', 'dea', 'unconscious', 'inconsciente'],
    blocks: [
      ['warning', "No answer, and no breathing or only gasps? Start now. You don't need training to help a teen or an adult.", '¿No responde, y no respira o solo jadea? Empiece ya. No necesita entrenamiento para ayudar a un adolescente o adulto.'],
      ['steps',
        ['Lay the person on their back on a firm, flat surface. Have somebody call {emergency}. If you are alone, call first, then start.', 'Acueste a la persona boca arriba sobre una superficie firme y plana. Pida a alguien que llame al {emergency}. Si está solo, llame primero y luego empiece.'],
        ["If you know that an AED (a defibrillator) is close by, have somebody get it, switch it on and follow its voice. Don't leave the person to look for one.", 'Si sabe que hay un DEA (un desfibrilador) cerca, pida que alguien lo traiga, enciéndalo y siga su voz. No deje a la persona sola para buscar uno.'],
        ['Put the heel of one hand on the middle of the chest, between the nipples. Put your other hand on top.', 'Ponga la base de una mano en medio del pecho, entre los pezones. Ponga la otra mano encima.', 'cpr-hands'],
        ['Push straight down about 2 inches (5 cm), hard and fast: 100 to 120 times a minute. Let the chest rise all the way each time.', 'Presione recto hacia abajo unas 2 pulgadas (5 cm), fuerte y rápido: de 100 a 120 veces por minuto. Deje que el pecho suba por completo cada vez.', 'cpr-push'],
        ['Trained in CPR? Give 2 breaths after every 30 pushes. Not trained? Just keep pushing.', '¿Sabe hacer la RCP? Dé 2 respiraciones después de cada 30 compresiones. ¿No sabe? Solo siga presionando.', 'breath'],
        ["Don't stop until help takes over or the person breathes normally. Then roll them onto their side and keep watching the breathing.", 'No pare hasta que la ayuda se haga cargo o la persona respire con normalidad. Luego póngala de lado y siga vigilando la respiración.', 'recovery']
      ],
      ['note', "Could it be an opioid overdose? If you have naloxone, give it, but don't stop CPR for it.", '¿Puede ser una sobredosis de opioides? Si tiene naloxona, désela, pero no detenga la RCP por eso.']
    ],
    sources: ['medline-cpr', 'medline-adult']
  },
  {
    id: 'cpr-child', section: FA,
    title: ['CPR: child or baby', 'RCP: niño o bebé'],
    summary: ['Children and babies need breaths too.', 'Los niños y los bebés también necesitan respiraciones.'],
    keywords: ['cpr', 'rcp', 'child', 'niño', 'baby', 'bebé', 'not breathing', 'no respira'],
    blocks: [
      ['warning', "Tap the child and shout, but don't shake. No answer, and no normal breathing within 10 seconds? Shout for help and start. Alone? Call {emergency} after about 2 minutes of CPR.", 'Toque al niño y llámelo, sin sacudirlo. ¿No responde y no respira con normalidad en 10 segundos? Grite pidiendo ayuda y empiece. ¿Está solo? Llame al {emergency} después de unos 2 minutos de RCP.'],
      ['text', 'One helper: 30 pushes, then 2 breaths. Two helpers: 15 pushes, then 2 breaths. Then start over. The pace is 100 to 120 pushes a minute.', 'Una persona: 30 compresiones, luego 2 respiraciones. Dos personas: 15 compresiones, luego 2 respiraciones. Después, vuelva a empezar. El ritmo es de 100 a 120 compresiones por minuto.'],
      ['heading', 'Child, from 1 year to puberty', 'Niño, de 1 año hasta la pubertad'],
      ['steps',
        ['Push with both hands on the middle of the chest, about 2 inches (5 cm) deep.', 'Presione con las dos manos en medio del pecho, unas 2 pulgadas (5 cm).', 'cpr-push'],
        ['For a breath, tilt the head back and lift the chin. Pinch the nose shut and cover the mouth with yours.', 'Para una respiración, incline la cabeza hacia atrás y levante la barbilla. Apriete la nariz y cubra la boca con la suya.', 'breath'],
        ['Blow for about 1 second, so that the chest rises.', 'Sople durante 1 segundo, de modo que el pecho se levante.']
      ],
      ['heading', 'Baby, under 1 year', 'Bebé, menor de 1 año'],
      ['steps',
        ['Hold the chest with both hands. Push with your two thumbs, side by side, just below the nipples, about 1½ inches (4 cm) deep. Too weak? Use the heel of one hand.', 'Rodee el pecho con las dos manos. Presione con los dos pulgares, uno al lado del otro, justo debajo de los pezones, unas 1½ pulgadas (4 cm). ¿No llega? Use la base de una mano.', 'baby-push'],
        ["For a breath, lift the chin and keep the baby's head level, face straight up. Don't tilt it far back like an adult's.", 'Para una respiración, levante la barbilla y mantenga la cabeza del bebé en posición neutra, con la cara hacia arriba. No la incline mucho hacia atrás como la de un adulto.'],
        ["Cover the baby's mouth and nose together with your mouth.", 'Cubra con su boca la boca y la nariz del bebé al mismo tiempo.', 'baby-breath'],
        ['Blow for about 1 second, so that the chest rises.', 'Sople durante 1 segundo, de modo que el pecho se levante.']
      ],
      ['text', 'When the child breathes normally again, roll them onto their side and keep watching the breathing.', 'Cuando el niño vuelva a respirar con normalidad, póngalo de lado y siga vigilando la respiración.']
    ],
    sources: ['medline-cpr', 'medline-child', 'medline-baby', 'redcross-baby']
  },
  {
    id: 'choking', section: FA, shortcut: ['Choking', 'Atragantado'],
    title: ['Choking: adult or child over 1 year', 'Atragantamiento: adulto o niño mayor de 1 año'],
    summary: ["When somebody can't speak, cough or breathe because something is stuck.", 'Cuando alguien no puede hablar, toser ni respirar porque tiene algo atorado.'],
    keywords: ['choking', 'atragantamiento', 'heimlich', 'throat', 'garganta', 'stuck', 'atorado'],
    blocks: [
      ['text', 'If the person can speak and cough hard, let them cough. If not, act:', 'Si la persona puede hablar y toser con fuerza, deje que tosa. Si no, actúe:'],
      ['steps',
        ['Have somebody call {emergency}. If you are alone, shout for help and start.', 'Pida a alguien que llame al {emergency}. Si está solo, grite pidiendo ayuda y empiece.'],
        ['5 blows on the back: stand behind the person and lean them forward until the chest is about level with the ground. Hit firmly between the shoulder blades with the heel of your hand.', '5 golpes en la espalda: párese detrás de la persona e inclínela hacia adelante hasta que el pecho quede casi paralelo al suelo. Golpee con firmeza entre los omóplatos con la base de la mano.', 'back-blows'],
        ['5 pushes into the belly: reach around from behind. Put your fist just above the belly button and well below the breastbone. Hold it with your other hand and pull fast, in and up.', '5 compresiones en el abdomen: rodee a la persona desde atrás. Ponga el puño justo encima del ombligo y bien por debajo del esternón. Sujételo con la otra mano y jale rápido, hacia adentro y hacia arriba.', 'belly-pushes'],
        ['Take turns, 5 and 5, until the object comes out or the person passes out.', 'Alterne, 5 y 5, hasta que salga el objeto o la persona se desmaye.'],
        ['Pregnant or very large? Put your arms around the chest, with your fist on the middle of the breastbone, and pull firmly backward.', '¿Está embarazada o es muy corpulenta? Rodee el pecho con los brazos, ponga el puño en medio del esternón y jale con firmeza hacia atrás.', 'chest-pushes'],
        ['If they pass out, start CPR. Look in the mouth before the breaths. Take out only something loose that you can see, because a stuck object can slide deeper.', 'Si se desmaya, empiece la RCP. Mire dentro de la boca antes de las respiraciones. Saque solo algo suelto que pueda ver, porque un objeto atorado puede hundirse más.']
      ],
      ['note', 'See a doctor afterwards, even if the object came out.', 'Vaya después al médico, aunque el objeto haya salido.']
    ],
    related: ['cpr-adult', 'choking-baby'],
    sources: ['medline-choking']
  },
  {
    id: 'choking-baby', section: FA,
    title: ['Choking: baby under 1 year', 'Atragantamiento: bebé menor de 1 año'],
    summary: ["When a baby can't cry, cough or breathe.", 'Cuando un bebé no puede llorar, toser ni respirar.'],
    keywords: ['choking', 'atragantamiento', 'baby', 'bebé', 'infant', 'throat', 'garganta'],
    blocks: [
      ['warning', "Don't do this if the baby coughs hard, cries loudly or breathes well enough. Did the baby stop breathing because of asthma, an infection, swelling or a blow to the head? Start CPR instead.", 'No haga esto si el bebé tose fuerte, llora con fuerza o respira bien. ¿Dejó de respirar por asma, una infección, hinchazón o un golpe en la cabeza? Empiece la RCP.'],
      ['steps',
        ['Lay the baby face down along your forearm, with the head lower than the body.', 'Acueste al bebé boca abajo sobre su antebrazo, con la cabeza más baja que el cuerpo.'],
        ['Give up to 5 quick, strong blows between the shoulder blades.', 'Dele hasta 5 golpes rápidos y fuertes entre los omóplatos.', 'baby-back'],
        ['Still stuck? Support the head and turn the baby face up. With the heel of one hand on the middle of the breastbone, just below the nipples, give up to 5 quick pushes.', '¿Sigue atorado? Sostenga la cabeza y voltee al bebé boca arriba. Con la base de una mano en medio del esternón, justo debajo de los pezones, haga hasta 5 compresiones rápidas.', 'baby-chest'],
        ['Take turns, 5 and 5, until the object comes out. Take out only something that you can see.', 'Alterne, 5 y 5, hasta que salga el objeto. Saque solo algo que pueda ver.'],
        ['If the baby passes out, have somebody call {emergency} and start CPR. Alone? Do CPR for 2 minutes before you call. Look in the mouth before the breaths.', 'Si el bebé pierde el conocimiento, pida que alguien llame al {emergency} y empiece la RCP. ¿Está solo? Haga la RCP durante 2 minutos antes de llamar. Mire dentro de la boca antes de las respiraciones.']
      ],
      ['note', "Call the baby's doctor afterwards, even if the baby seems fine.", 'Llame después al médico del bebé, aunque parezca estar bien.']
    ],
    related: ['cpr-child', 'choking'],
    sources: ['medline-choking-baby']
  },
  {
    id: 'bleeding', section: FA, shortcut: ['Bleeding', 'Hemorragia'],
    title: ['Heavy bleeding', 'Hemorragia fuerte'],
    summary: ['Press hard, and keep pressing.', 'Presione fuerte y no suelte.'],
    keywords: ['blood', 'sangre', 'bleeding', 'hemorragia', 'wound', 'herida', 'tourniquet', 'torniquete', 'cut', 'corte'],
    blocks: [
      ['warning', "Call {emergency} if the bleeding is severe or doesn't stop, or for signs of shock: pale, clammy skin, a fast pulse, dizziness, confusion.", 'Llame al {emergency} si la hemorragia es fuerte o no se detiene, o si hay señales de shock: piel pálida y sudorosa, pulso rápido, mareo, confusión.'],
      ['steps',
        ["Press hard right on the wound with a clean cloth or your hand. Don't let go, and don't lift the cloth to look.", 'Presione fuerte justo sobre la herida con una tela limpia o con la mano. No suelte ni levante la tela para mirar.', 'press'],
        ['Cloth soaked? Put another one on top and keep pressing.', '¿La tela está empapada? Ponga otra encima y siga presionando.'],
        ["Something is stuck in the wound? Don't pull it out. Put cloth around it and tape it in place.", '¿Hay algo clavado en la herida? No lo saque. Ponga tela alrededor y fíjelo con cinta.'],
        ['Lay the person down, keep the hurt part still and cover them with a blanket. Raise the feet about 12 inches (30 cm), but not if the head, neck, back or legs may be hurt.', 'Acueste a la persona, no mueva la parte herida y cúbrala con una manta. Levántele los pies unas 12 pulgadas (30 cm), pero no si puede tener lesiones en la cabeza, el cuello, la espalda o las piernas.', 'legs-up'],
        ['A wound on the belly, chest, neck or groin, or somebody who takes blood thinners? Get medical help right away, even if it looks small.', '¿Una herida en el abdomen, el pecho, el cuello o la ingle, o alguien que toma anticoagulantes? Busque ayuda médica de inmediato, aunque parezca pequeña.']
      ],
      ['heading', "An arm or a leg that won't stop bleeding", 'Un brazo o una pierna que no deja de sangrar'],
      ['steps',
        ["Only if pressing doesn't stop it and the person could die from it: put a tourniquet 2 to 3 inches (5 to 7.5 cm) above the wound, not on a joint. Put it over clothes or a folded cloth, not on bare skin.", 'Solo si presionar no la detiene y la persona podría morir: ponga un torniquete de 2 a 3 pulgadas (5 a 7.5 cm) por encima de la herida, no sobre una articulación. Póngalo sobre la ropa o una tela doblada, no sobre la piel.', 'tourniquet'],
        ['Tighten it until the bleeding stops. Write down the time.', 'Apriételo hasta que se detenga la sangre. Anote la hora.'],
        ['Leave it on until help takes over. Too long can harm the arm or leg, so get help fast.', 'Déjelo puesto hasta que la ayuda se haga cargo. Demasiado tiempo puede dañar el brazo o la pierna, así que busque ayuda rápido.']
      ]
    ],
    related: ['shock', 'wounds'],
    sources: ['medline-bleeding']
  },
  {
    id: 'breathing', section: FA,
    title: ['Trouble breathing', 'Dificultad para respirar'],
    summary: ['Always an emergency.', 'Siempre es una emergencia.'],
    keywords: ['asthma', 'asma', 'breath', 'respirar', 'inhaler', 'inhalador', 'blue lips', 'labios azules'],
    blocks: [
      ['warning', "Call {emergency} right away. Don't wait to see if it gets better.", 'Llame al {emergency} de inmediato. No espere a ver si mejora.'],
      ['text', 'Signs: fast breathing, wheezing or gurgling, blue lips or fingernails, sweating, confusion or sleepiness, hardly able to speak, having to sit up to breathe.', 'Señales: respiración rápida, silbidos o gorgoteo, labios o uñas azules, sudor, confusión o sueño, casi no poder hablar, tener que sentarse para respirar.'],
      ['steps',
        ['Help the person use their own medicine, such as an asthma inhaler or home oxygen.', 'Ayude a la persona a usar su propia medicina, como un inhalador para el asma u oxígeno.'],
        ['Loosen tight clothes. Nothing to eat or drink, and no pillow under the head.', 'Aflójele la ropa apretada. Nada de comer ni de beber, y sin almohada debajo de la cabeza.'],
        ['Keep watching. If the wheezing stops, it can also mean that things got worse.', 'Siga vigilando. Si los silbidos paran, también puede ser que haya empeorado.'],
        ['If they stop breathing, start CPR.', 'Si deja de respirar, empiece la RCP.']
      ]
    ],
    related: ['cpr-adult', 'allergy'],
    sources: ['medline-breathing']
  },
  {
    id: 'heart-attack', section: FA,
    title: ['Heart attack', 'Ataque al corazón (infarto)'],
    summary: ["Call for help even if you aren't sure.", 'Pida ayuda aunque no esté seguro.'],
    keywords: ['chest pain', 'dolor de pecho', 'heart', 'corazón', 'infarto', 'aspirin', 'aspirina'],
    blocks: [
      ['warning', "Call {emergency}, even if you aren't sure. Don't wait to see if it goes away.", 'Llame al {emergency}, aunque no esté seguro. No espere a ver si se pasa.'],
      ['text', 'Signs: pressure or pain in the chest that lasts more than a few minutes or comes back. Pain in the arms, shoulders, back, jaw or upper belly. Short of breath, cold sweat, upset stomach, dizziness. Women, older people and people with diabetes may feel only mild signs.', 'Señales: presión o dolor en el pecho que dura más de unos minutos o que vuelve. Dolor en los brazos, los hombros, la espalda, la mandíbula o la parte alta del abdomen. Falta de aire, sudor frío, náuseas, mareo. Las mujeres, las personas mayores y las personas con diabetes pueden tener solo señales leves.'],
      ['steps',
        ['Let the person sit and rest. Loosen tight clothes.', 'Deje que la persona se siente y descanse. Aflójele la ropa apretada.'],
        ['Ask about medicine for chest pain, such as nitroglycerin, and help them take it.', 'Pregunte si tiene medicina para el dolor de pecho, como nitroglicerina, y ayúdele a tomarla.'],
        ["Aspirin only if a doctor or the operator says so, and never for somebody who is allergic to it. Call first. Don't wait for it.", 'Aspirina solo si lo indica un médico o el operador, y nunca si la persona es alérgica. Llame primero. No espere por eso.'],
        ['Stay with the person. Nothing by mouth except their heart medicine.', 'Quédese con la persona. Nada por la boca, salvo su medicina para el corazón.'],
        ["If they don't answer and don't breathe, start CPR.", 'Si no responde y no respira, empiece la RCP.']
      ]
    ],
    related: ['cpr-adult'],
    sources: ['medline-heart']
  },
  {
    id: 'stroke', section: FA,
    title: ['Stroke', 'Derrame o ataque cerebral'],
    summary: ['Face, arms, speech, time.', 'Cara, brazos, habla, tiempo.'],
    keywords: ['stroke', 'derrame', 'face', 'cara', 'speech', 'habla', 'numb', 'adormecido'],
    blocks: [
      ['steps',
        ['Face: ask for a smile. Does one side hang down?', 'Cara: pídale que sonría. ¿Se le cae un lado?', 'stroke-face'],
        ['Arms: ask to raise both arms. Does one drift down?', 'Brazos: pídale que levante los dos brazos. ¿Uno baja solo?', 'stroke-arms'],
        ['Speech: ask them to say something. Does it sound slurred or strange?', 'Habla: pídale que diga algo. ¿Suena raro o arrastra las palabras?', 'stroke-speech'],
        ['Time: any of these? Call {emergency} right away. Every minute counts.', 'Tiempo: ¿ve algo de esto? Llame al {emergency} de inmediato. Cada minuto cuenta.', 'call']
      ],
      ['text', 'It can also be sudden weakness or numbness on one side, confusion, trouble understanding, seeing or walking, dizziness, loss of balance, or a sudden, very bad headache without a known cause.', 'También puede ser debilidad o adormecimiento repentino de un lado, confusión, problemas para entender, ver o caminar, mareo, pérdida del equilibrio, o un dolor de cabeza muy fuerte y repentino sin causa conocida.'],
      ['note', 'Remember when it began. One treatment only works in the first 4 hours.', 'Recuerde a qué hora empezó. Un tratamiento solo funciona en las primeras 4 horas.']
    ],
    sources: ['medline-stroke']
  },
  {
    id: 'allergy', section: FA,
    title: ['Severe allergic reaction', 'Reacción alérgica grave'],
    summary: ['Epinephrine first, then call.', 'Primero la epinefrina, luego llame.'],
    keywords: ['allergy', 'alergia', 'epipen', 'epinephrine', 'epinefrina', 'swollen', 'hinchado', 'bee', 'abeja'],
    blocks: [
      ['text', 'Signs, often within minutes: hives, a swollen face or tongue, trouble breathing or swallowing, a hoarse or whispering voice, noisy breathing, dizziness, vomiting.', 'Señales, a menudo en minutos: ronchas, cara o lengua hinchada, dificultad para respirar o tragar, voz ronca o en susurro, respiración ruidosa, mareo, vómitos.'],
      ['steps',
        ['Is there epinephrine (an injector or a nasal spray)? Help the person use it right away.', '¿Hay epinefrina (en inyector o en aerosol nasal)? Ayude a la persona a usarla de inmediato.', 'epinephrine'],
        ['Call {emergency}.', 'Llame al {emergency}.'],
        ["Lay them flat with the feet about 12 inches (30 cm) up. Not if it's uncomfortable, if they vomit, or if the head, neck, back or legs may be hurt. No pillow if they have trouble breathing.", 'Acuéstela plana con los pies levantados unas 12 pulgadas (30 cm). No si le incomoda, si vomita, o si puede tener lesiones en la cabeza, el cuello, la espalda o las piernas. Sin almohada si le cuesta respirar.', 'legs-up'],
        ['Nothing by mouth if they have trouble breathing.', 'Nada por la boca si le cuesta respirar.'],
        ['If they stop breathing, start CPR.', 'Si deja de respirar, empiece la RCP.'],
        ["A bee stinger in the skin? Scrape it off with a card or a fingernail. Don't squeeze it with tweezers.", '¿Un aguijón de abeja en la piel? Ráspelo con una tarjeta o una uña. No lo apriete con pinzas.', 'scrape']
      ]
    ],
    related: ['cpr-adult', 'bites'],
    sources: ['medline-allergy']
  },
  {
    id: 'seizure', section: FA,
    title: ['Seizure', 'Convulsiones'],
    summary: ["Protect the person. Don't hold them down.", 'Proteja a la persona. No la sujete.'],
    keywords: ['seizure', 'convulsión', 'epilepsy', 'epilepsia', 'shaking', 'ataque'],
    blocks: [
      ['steps',
        ['Lay the person on the ground. Move furniture and sharp things away. Put something soft under the head. Only move them somewhere else if they are in danger.', 'Acueste a la persona en el suelo. Aparte muebles y objetos filosos. Ponga algo suave debajo de la cabeza. Llévela a otro lugar solo si corre peligro.', 'seizure-safe'],
        ['Loosen tight clothes, above all at the neck. Turn the person on their side.', 'Afloje la ropa apretada, sobre todo en el cuello. Ponga a la persona de lado.', 'recovery'],
        ["Don't hold them down. Put nothing in their mouth, not even your fingers. No food or drink until they are fully awake.", 'No la sujete. No le ponga nada en la boca, ni siquiera los dedos. Nada de comer ni de beber hasta que esté bien despierta.', 'nothing-in-mouth'],
        ['Look at the clock. Stay with them until they are well or help arrives.', 'Mire el reloj. Quédese con ella hasta que se recupere o llegue la ayuda.'],
        ["Don't start CPR during the seizure. If they don't breathe once it has clearly stopped, start CPR.", 'No empiece la RCP durante las convulsiones. Si no respira cuando ya hayan parado del todo, empiece la RCP.'],
        ['Look for a medical ID bracelet. It may say what to do.', 'Busque una pulsera de identificación médica. Puede decir qué hacer.']
      ],
      ['warning', "Call {emergency} if it lasts longer than 2 to 5 minutes, if another one follows, if they don't wake up, if it's the first one or different from the usual ones, if it happened in water, or if they are pregnant, hurt or have diabetes.", 'Llame al {emergency} si dura más de 2 a 5 minutos, si sigue otra, si no despierta, si es la primera o distinta de las habituales, si ocurrió en el agua, o si está embarazada, herida o tiene diabetes.'],
      ['note', 'A child with a fever? Cool them slowly with lukewarm water, not a cold bath, and call the doctor.', '¿Un niño con fiebre? Refrésquelo poco a poco con agua tibia, sin baño frío, y llame al médico.']
    ],
    sources: ['medline-seizure']
  },
  {
    id: 'low-sugar', section: FA,
    title: ['Low blood sugar', 'Azúcar baja en la sangre'],
    summary: ['Mostly in people who take insulin.', 'Sobre todo en personas que usan insulina.'],
    keywords: ['diabetes', 'insulin', 'insulina', 'sugar', 'azúcar', 'shaking', 'temblor'],
    blocks: [
      ['text', 'Signs: shaking, sweating, hunger, a fast heartbeat, a headache, being cranky or confused.', 'Señales: temblor, sudor, hambre, corazón acelerado, dolor de cabeza, mal humor o confusión.'],
      ['steps',
        ['Awake and able to swallow? Give one of these: half a cup (120 ml) of juice or regular soda, 1 tablespoon of sugar or honey, or 4 glucose tablets.', '¿Está despierta y puede tragar? Dele una de estas cosas: media taza (120 ml) de jugo o de refresco con azúcar, 1 cucharada de azúcar o miel, o 4 tabletas de glucosa.'],
        ['Wait 15 minutes, then measure again. Still under 70 mg/dL, or no meter and not better? Give the same again.', 'Espere 15 minutos y vuelva a medir. ¿Sigue por debajo de 70 mg/dL, o no tiene medidor y no mejora? Dele lo mismo otra vez.'],
        ['Under 54 mg/dL is dangerous. Act right away.', 'Por debajo de 54 mg/dL es peligroso. Actúe de inmediato.']
      ],
      ['warning', "Call {emergency} if they get less alert, can't be woken up, or don't get better after eating sugar. Did their doctor prescribe glucagon? Use it the way you were shown.", 'Llame al {emergency} si está cada vez menos alerta, si no se despierta, o si no mejora después de comer azúcar. ¿El médico le recetó glucagón? Úselo como le enseñaron.'],
      ['note', 'Nobody with low blood sugar should drive.', 'Nadie con azúcar baja debe manejar.']
    ],
    sources: ['medline-sugar']
  },
  {
    id: 'poison', section: FA,
    title: ['Poisoning', 'Envenenamiento'],
    summary: ['What to do, and whom to ask.', 'Qué hacer y a quién preguntar.'],
    keywords: ['poison', 'veneno', 'swallowed', 'tragó', 'chemical', 'químico', 'overdose', 'sobredosis', 'gas'],
    blocks: [
      ['warning', "Call {emergency} if the person collapses, has a seizure, has trouble breathing or can't be woken up.", 'Llame al {emergency} si la persona se desploma, tiene convulsiones, le cuesta respirar o no se despierta.'],
      ['text', "Otherwise call the poison center of your country right away. If it has none, or if you don't know the number, call a doctor or {emergency}. Don't wait for signs. Do what they tell you.", 'Si no, llame de inmediato al centro de toxicología de su país. Si no hay ninguno o no sabe el número, llame a un médico o al {emergency}. No espere a que haya síntomas. Haga lo que le digan.'],
      ['steps',
        ["Don't make the person throw up. Give nothing against the poison, no lemon juice or vinegar either, unless the poison center tells you to.", 'No haga vomitar a la persona. No le dé nada contra el veneno, tampoco jugo de limón ni vinagre, a menos que se lo indique el centro.'],
        ['Have the container at hand when you call. Take it along to the hospital if you can.', 'Tenga el envase a la mano cuando llame. Llévelo al hospital si puede.'],
        ["Swallowed the poison? Roll the person onto the left side. Nothing by mouth if they aren't awake.", '¿Tragó el veneno? Ponga a la persona sobre el lado izquierdo. Nada por la boca si no está despierta.'],
        ['Poison on the clothes? Take them off and rinse the skin with water.', '¿Hay veneno en la ropa? Quítesela y enjuague la piel con agua.'],
        ["Gas or smoke? Call for help first, and go in only if it's safe. Open the windows and light nothing. Everybody who breathed it needs a doctor, even if they seem fine.", '¿Gas o humo? Primero pida ayuda y entre solo si es seguro. Abra las ventanas y no encienda nada. Toda persona que lo respiró necesita un médico, aunque parezca estar bien.'],
        ['If they stop breathing, start CPR.', 'Si deja de respirar, empiece la RCP.']
      ]
    ],
    related: ['generator-co', 'eye-chemical'],
    sources: ['medline-poison', 'poison-control']
  },
  {
    id: 'shock', section: FA,
    title: ['Shock', 'Estado de shock'],
    summary: ['Can follow heavy bleeding, a bad injury or an allergic reaction.', 'Puede aparecer después de una hemorragia, una lesión grave o una reacción alérgica.'],
    keywords: ['shock', 'pale', 'pálido', 'weak pulse', 'pulso débil', 'collapse', 'desmayo'],
    blocks: [
      ['warning', "Call {emergency}. Don't wait to see if it gets worse.", 'Llame al {emergency}. No espere a ver si empeora.'],
      ['text', 'Signs: pale, cool, sweaty skin, blue lips or nails, a fast and weak pulse, fast and shallow breathing, dizziness, confusion, passing out.', 'Señales: piel pálida, fría y sudorosa, labios o uñas azules, pulso rápido y débil, respiración rápida y corta, mareo, confusión, desmayo.'],
      ['steps',
        ["Lay the person flat and don't raise the head. Raise the legs about 12 inches (30 cm) only if they are awake and the head, neck, back and legs aren't hurt.", 'Acueste a la persona plana y no le levante la cabeza. Levántele las piernas unas 12 pulgadas (30 cm) solo si está despierta y no tiene lesiones en la cabeza, el cuello, la espalda ni las piernas.', 'legs-up'],
        ['Keep them warm and loosen tight clothes. Nothing to eat or drink.', 'Manténgala abrigada y aflójele la ropa apretada. Nada de comer ni de beber.'],
        ['If they vomit, turn them onto one side. If the neck or back may be hurt, roll head, neck and back together.', 'Si vomita, póngala de lado. Si el cuello o la espalda pueden estar lesionados, gire juntos la cabeza, el cuello y la espalda.', 'recovery'],
        ['Check the breathing at least every 5 minutes. If it stops, start CPR.', 'Revise la respiración al menos cada 5 minutos. Si se detiene, empiece la RCP.']
      ]
    ],
    related: ['bleeding', 'cpr-adult'],
    sources: ['medline-shock']
  },
  {
    id: 'burns', section: FA, shortcut: ['Burns', 'Quemaduras'],
    title: ['Burns', 'Quemaduras'],
    summary: ['Cool a small burn with water, never with ice.', 'Enfríe una quemadura pequeña con agua, nunca con hielo.'],
    keywords: ['burn', 'quemadura', 'fire', 'fuego', 'hot water', 'agua caliente', 'blister', 'ampolla'],
    blocks: [
      ['warning', "Call {emergency} if the burn is as large as the palm of your hand or larger, looks white or charred, comes from electricity or chemicals, if the person breathed in smoke, has a burned face, a hoarse voice or trouble breathing, or if you aren't sure.", 'Llame al {emergency} si la quemadura es del tamaño de la palma de la mano o más grande, si se ve blanca o carbonizada, si fue por electricidad o químicos, si la persona respiró humo, tiene la cara quemada, la voz ronca o le cuesta respirar, o si no está seguro.'],
      ['steps',
        ['Clothes on fire? Stop, drop and roll. Wrap the person in thick cloth or pour water over them.', '¿Se prende la ropa? Deténgase, tírese al suelo y ruede. Envuelva a la persona en una tela gruesa o échele agua.', 'drop-roll'],
        ["Small burn with unbroken skin: hold it under cool water for 5 to 30 minutes, without ice. Then cover it with a clean, dry bandage.", 'Quemadura pequeña con la piel intacta: póngala bajo agua fresca de 5 a 30 minutos, sin hielo. Luego cúbrala con un vendaje limpio y seco.', 'cool-water'],
        ["Large or deep burn: cover it with a clean, dry cloth and keep it higher than the heart. Don't put it in cold water. Nothing to eat or drink.", 'Quemadura grande o profunda: cúbrala con una tela limpia y seca y manténgala más alta que el corazón. No la meta en agua fría. Nada de comer ni de beber.'],
        ["Leave on whatever sticks to the skin. Don't break blisters, and don't breathe or cough on the burn.", 'Deje lo que esté pegado a la piel. No reviente las ampollas, y no respire ni tosa sobre la quemadura.'],
        ['No butter, oil, ice or cream on a bad burn.', 'Nada de mantequilla, aceite, hielo ni cremas en una quemadura grave.']
      ],
      ['text', 'Treat it as a large burn if it has blisters and is on the face, hands, feet, groin or bottom, over a big joint, or wider than 2 to 3 inches (5 to 7.5 cm). Not sure? Treat it as large.', 'Trátela como quemadura grande si tiene ampollas y está en la cara, las manos, los pies, la ingle o las nalgas, sobre una articulación grande, o si mide más de 2 a 3 pulgadas (5 a 7.5 cm). ¿No está seguro? Trátela como grande.'],
      ['text', 'Children under 5, people over 55 and people with a weak immune system should see a doctor right away.', 'Los niños menores de 5 años, las personas mayores de 55 y quienes tienen las defensas bajas deben ver a un médico de inmediato.']
    ],
    related: ['electric', 'eye-chemical'],
    sources: ['medline-burns']
  },
  {
    id: 'electric', section: FA,
    title: ['Electric shock', 'Descarga eléctrica'],
    summary: ['Cut the power before you touch the person.', 'Corte la corriente antes de tocar a la persona.'],
    keywords: ['electricity', 'electricidad', 'power line', 'cable eléctrico', 'shock', 'descarga'],
    blocks: [
      ['warning', "Don't touch somebody who still touches the electricity.", 'No toque a alguien que sigue en contacto con la electricidad.'],
      ['steps',
        ['Turn off the breaker or pull the plug. Switching off the appliance may not be enough.', 'Apague el interruptor principal o desenchufe el cable. Apagar el aparato puede no ser suficiente.'],
        ["Can't turn it off? Stand on something dry, such as a rubber mat. Push the person away with something dry that isn't metal, such as a broom.", '¿No puede cortar la corriente? Párese sobre algo seco, como un tapete de goma. Aparte a la persona con algo seco que no sea de metal, como una escoba.', 'push-away'],
        ['High-voltage power line outdoors: stay at least 20 feet (6 meters) away until the power is off.', 'Cable de alta tensión en la calle: quédese al menos a 20 pies (6 metros) hasta que corten la corriente.', 'power-line'],
        ["A power line fell on your car? Stay in the car unless it's on fire.", '¿Cayó un cable sobre su auto? Quédese adentro, a menos que haya fuego.'],
        ["Call {emergency}. If the person doesn't answer and doesn't breathe, start CPR.", 'Llame al {emergency}. Si la persona no responde y no respira, empiece la RCP.'],
        ['Rinse burns with cool running water. No ice, butter or ointment, and no fluffy bandages.', 'Enjuague las quemaduras con agua corriente fresca. Sin hielo, mantequilla ni ungüentos, y sin vendas que suelten pelusa.', 'cool-water'],
        ["Don't move the head or neck. The person may have fallen.", 'No le mueva la cabeza ni el cuello. Puede haberse caído.']
      ]
    ],
    related: ['cpr-adult', 'burns'],
    sources: ['medline-electric']
  },
  {
    id: 'drowning', section: FA,
    title: ['Drowning', 'Ahogamiento en el agua'],
    summary: ["Reach or throw. Don't go in.", 'Extienda o lance algo. No entre al agua.'],
    keywords: ['drowning', 'ahogado', 'water', 'agua', 'pool', 'piscina', 'ice', 'hielo'],
    blocks: [
      ['steps',
        ["Don't go into the water or onto the ice. Reach out with a pole, or throw a rope tied to something that floats. Then pull the person in.", 'No entre al agua ni pise el hielo. Extienda un palo o lance una cuerda atada a algo que flote. Luego jale a la persona.', 'reach'],
        ['Call {emergency}.', 'Llame al {emergency}.'],
        ["Not breathing? Give rescue breaths as soon as you can, even on the way to the shore. On land, start CPR with breaths if the person doesn't answer and doesn't breathe.", '¿No respira? Dele respiraciones de rescate lo antes posible, incluso camino a la orilla. En tierra, empiece la RCP con respiraciones si la persona no responde y no respira.'],
        ["Don't push on the belly, unless the airway stays blocked after several tries to clear it and give breaths.", 'No presione el abdomen, a menos que las vías respiratorias sigan bloqueadas después de varios intentos de despejarlas y dar respiraciones.'],
        ['Keep the head and neck in line with the back, above all after a dive into shallow water.', 'Mantenga la cabeza y el cuello alineados con la espalda, sobre todo si se tiró en agua poco profunda.'],
        ['Take off wet clothes and cover the person with something warm.', 'Quite la ropa mojada y cubra a la persona con algo abrigado.'],
        ['Anybody who needed breaths or CPR must go to the hospital, even if they seem fine. Everybody else who almost drowned should see a doctor.', 'Toda persona que necesitó respiraciones o RCP debe ir al hospital, aunque parezca estar bien. Las demás que casi se ahogaron deben ver a un médico.']
      ]
    ],
    related: ['cpr-adult', 'cpr-child', 'cold'],
    sources: ['medline-drowning']
  },
  {
    id: 'fracture', section: FA,
    title: ['Broken bones and sprains', 'Fracturas y esguinces'],
    summary: ['If you are not sure, treat it like a break.', 'Si no está seguro, trátelo como una fractura.'],
    keywords: ['broken', 'fractura', 'bone', 'hueso', 'sprain', 'esguince', 'splint', 'férula', 'fall', 'caída'],
    blocks: [
      ['warning', "Call {emergency} for the head, neck, back, pelvis, hip or upper leg, for heavy bleeding, if a bone sticks out, if the person isn't fully awake, or if the part beyond the injury is pale, cold or blue. Don't move them unless you must.", 'Llame al {emergency} si es la cabeza, el cuello, la espalda, la pelvis, la cadera o el muslo, si sangra mucho, si sale un hueso, si la persona no está bien despierta, o si la parte más allá de la lesión está pálida, fría o azul. No la mueva a menos que sea necesario.'],
      ['steps',
        ["Keep the person still. Cover an open wound with a clean cloth. Don't straighten anything.", 'Que la persona no se mueva. Cubra una herida abierta con una tela limpia. No enderece nada.'],
        ["Press on the skin beyond the injury. It should turn pink again in about 2 seconds. If it doesn't, or if there is no feeling or pulse, call {emergency}.", 'Presione la piel más allá de la lesión. Debe volver a su color en unos 2 segundos. Si no, o si no hay sensibilidad ni pulso, llame al {emergency}.'],
        ['Splint it the way it lies, with a board, a stick or a rolled newspaper, and soft cloth as padding. No board? Use a rolled blanket or clothes. The splint must reach past the joints above and below.', 'Ponga una férula sin cambiar la posición, con una tabla, un palo o un periódico enrollado, y tela suave como relleno. ¿No hay tabla? Use una manta o ropa enrollada. Debe pasar de las articulaciones de arriba y de abajo.', 'splint'],
        ['Tie it above and below the injury, not on it and not too tight. Loosen it if the part beyond it swells, turns pale or goes numb.', 'Amárrela por encima y por debajo de la lesión, no sobre ella y sin apretar demasiado. Aflójela si la parte más allá se hincha, se pone pálida o se duerme.'],
        ['More pain with the splint? Take it off and get help.', '¿Más dolor con la férula? Quítela y busque ayuda.'],
        ['Put a cold pack wrapped in cloth on it, and raise the hurt part.', 'Ponga una compresa fría envuelta en tela y levante la parte lesionada.']
      ]
    ],
    related: ['head-injury', 'bleeding', 'shock'],
    sources: ['medline-fracture', 'medline-splint']
  },
  {
    id: 'head-injury', section: FA,
    title: ['Head, neck or back injury', 'Golpe en la cabeza, el cuello o la espalda'],
    summary: ["Don't move the person.", 'No mueva a la persona.'],
    keywords: ['head', 'cabeza', 'neck', 'cuello', 'back', 'espalda', 'concussion', 'conmoción', 'fall', 'caída'],
    blocks: [
      ['warning', "Call {emergency} if the person stops breathing, passes out, even for a moment, bleeds heavily from the head or face, gets very sleepy or confused, acts or speaks strangely, vomits more than once, has a seizure, a stiff neck, a very bad headache or pupils of different sizes, or can't move an arm or a leg.", 'Llame al {emergency} si la persona deja de respirar, si se desmaya, aunque sea un momento, si sangra mucho de la cabeza o la cara, si tiene mucho sueño o está confundida, si actúa o habla de forma extraña, si vomita más de una vez, si tiene convulsiones, el cuello rígido, un dolor de cabeza muy fuerte o pupilas de distinto tamaño, o si no puede mover un brazo o una pierna.'],
      ['steps',
        ["Check the breathing first. Don't move the person unless you must, and don't shake them. Leave a helmet on if the injury may be serious.", 'Primero revise la respiración. No mueva a la persona a menos que sea necesario, y no la sacuda. Si la lesión puede ser grave, no le quite el casco.'],
        ["Breathing, but not waking up? Hold the head with both hands, in line with the back, until help arrives.", '¿Respira, pero no despierta? Sostenga la cabeza con las dos manos, alineada con la espalda, hasta que llegue la ayuda.', 'hold-head'],
        ['If they vomit, roll head, neck and body to the side together.', 'Si vomita, gire juntos la cabeza, el cuello y el cuerpo hacia un lado.'],
        ["Press a clean cloth on a bleeding wound. If the skull may be broken, only cover it. Don't wash a deep or heavily bleeding wound, and don't pull out anything stuck in it.", 'Presione una tela limpia sobre una herida que sangra. Si el cráneo puede estar roto, solo cúbrala. No lave una herida profunda o que sangra mucho, ni saque nada clavado.'],
        ['Put ice wrapped in a towel on a bump.', 'Ponga hielo envuelto en una toalla sobre un chichón.'],
        ['Signs can come later. Somebody should keep an eye on the person. No alcohol for 48 hours after a serious head injury.', 'Las señales pueden aparecer después. Alguien debe vigilar a la persona. Nada de alcohol durante 48 horas después de una lesión grave en la cabeza.']
      ]
    ],
    sources: ['medline-head']
  },
  {
    id: 'wounds', section: FA,
    title: ['Cuts, scrapes and nosebleeds', 'Cortes, raspones y sangre de la nariz'],
    summary: ['For small wounds.', 'Para heridas pequeñas.'],
    keywords: ['cut', 'corte', 'scrape', 'raspón', 'nosebleed', 'nariz', 'infection', 'infección', 'tetanus', 'tétanos'],
    blocks: [
      ['steps',
        ['Wash a small wound with soap and clean, warm water. Pat it dry and cover it with a clean bandage.', 'Lave una herida pequeña con jabón y agua limpia y tibia. Séquela con toques suaves y cúbrala con un vendaje limpio.'],
        ["Don't clean a large or deep wound, and don't pull out anything stuck in it. Cover it and get medical help.", 'No limpie una herida grande o profunda ni saque nada clavado. Cúbrala y busque ayuda médica.'],
        ["Get medical help if it may need stitches, if dirt doesn't come out, after a bite, if it's on the belly, chest, neck or groin, or if the last tetanus shot was more than 10 years ago.", 'Busque ayuda médica si puede necesitar puntos, si la suciedad no sale, si fue una mordedura, si está en el abdomen, el pecho, el cuello o la ingle, o si la última vacuna contra el tétanos fue hace más de 10 años.'],
        ['More pain, redness or swelling, pus, a fever or red streaks are signs of an infection. Get medical help right away.', 'Más dolor, enrojecimiento o hinchazón, pus, fiebre o líneas rojas son señales de infección. Busque ayuda médica de inmediato.']
      ],
      ['heading', 'Nosebleed', 'Sangre de la nariz'],
      ['steps',
        ['Sit down, lean forward and breathe through the mouth.', 'Siéntese, inclínese hacia adelante y respire por la boca.'],
        ["Squeeze the soft part of the nose shut for a full 10 minutes, and don't look earlier.", 'Apriete la parte blanda de la nariz durante 10 minutos completos, sin mirar antes.', 'nosebleed'],
        ["Get emergency care if it hasn't stopped after 20 minutes, if it began after a hit on the head, if the nose looks crooked, or if the person takes blood thinners.", 'Busque atención de emergencia si no para en 20 minutos, si empezó con un golpe en la cabeza, si la nariz se ve torcida, o si la persona toma anticoagulantes.'],
        ["Afterwards, don't lie down, and don't sniff or blow your nose for several hours.", 'Después, no se acueste ni se suene o aspire la nariz durante varias horas.']
      ]
    ],
    related: ['bleeding'],
    sources: ['medline-bleeding', 'medline-nose']
  },
  {
    id: 'eye-chemical', section: FA,
    title: ['Eyes, and chemicals on the skin', 'Ojos, y químicos en la piel'],
    summary: ['Rinse for at least 15 minutes.', 'Enjuague durante al menos 15 minutos.'],
    keywords: ['eye', 'ojo', 'chemical', 'químico', 'bleach', 'cloro', 'splash', 'salpicadura'],
    blocks: [
      ['warning', "Call {emergency} if the person has trouble breathing, has a seizure, passes out, or has a large or deep burn.", 'Llame al {emergency} si a la persona le cuesta respirar, tiene convulsiones, se desmaya, o tiene una quemadura grande o profunda.'],
      ['steps',
        ['Chemical in the eye: rinse right away with a gentle stream of clean, cool water for at least 15 minutes. Hold the eyelid open, with the hurt eye lower than the other one. Take out a contact lens that is still in after that. Then get medical help.', 'Químico en el ojo: enjuague de inmediato con un chorro suave de agua limpia y fresca durante al menos 15 minutos. Mantenga abierto el párpado, con el ojo afectado más abajo que el otro. Quite el lente de contacto si sigue ahí después. Luego busque ayuda médica.', 'eye-rinse'],
        ['Chemical on the skin: protect yourself first. Brush off dry powder, away from the eyes. Take off clothes and jewelry there. Rinse with cool running water for at least 15 minutes.', 'Químico en la piel: protéjase usted primero. Sacuda el polvo seco, lejos de los ojos. Quite la ropa y las joyas de ahí. Enjuague con agua corriente fresca durante al menos 15 minutos.'],
        ["No water on dry lime, or on metals such as sodium, potassium, magnesium, phosphorus or lithium. Brush lime off, and ask a poison center or a doctor what to do.", 'No eche agua sobre cal seca, ni sobre metales como sodio, potasio, magnesio, fósforo o litio. Sacuda la cal y pregunte al centro de control de envenenamiento o a un médico qué hacer.'],
        ['Put no ointment on it, and nothing to neutralize it, unless a poison center or a doctor tells you to.', 'No ponga ungüentos ni nada para neutralizarlo, a menos que se lo indique el centro de control de envenenamiento o un médico.'],
        ["Sand in the eye: don't rub. Blink, or rinse with clean water.", 'Arena en el ojo: no se frote. Parpadee o enjuague con agua limpia.'],
        ["Something is stuck in the eye: leave it there and don't press. Cover both eyes loosely and get medical help right away.", 'Algo clavado en el ojo: déjelo ahí y no presione. Cubra los dos ojos sin apretar y busque ayuda médica de inmediato.']
      ]
    ],
    related: ['poison', 'burns'],
    sources: ['medline-eye', 'medline-chemical']
  },
  {
    id: 'bites', section: FA,
    title: ['Bites, stings and ticks', 'Mordeduras, picaduras y garrapatas'],
    summary: ['Snakes, animals, bees and ticks.', 'Serpientes, animales, abejas y garrapatas.'],
    keywords: ['snake', 'serpiente', 'dog', 'perro', 'bite', 'mordedura', 'bee', 'abeja', 'wasp', 'avispa', 'tick', 'garrapata', 'rabies', 'rabia'],
    blocks: [
      ['heading', 'Snake', 'Serpiente'],
      ['steps',
        ['Call {emergency}, even if nothing hurts. Bad signs can take hours to appear. Keep the person calm and still, with the bite at the height of the heart.', 'Llame al {emergency}, aunque no duela. Las señales graves pueden tardar horas en aparecer. Mantenga a la persona tranquila y quieta, con la mordedura a la altura del corazón.'],
        ['Take off rings and tight clothes. No tourniquet, no ice, no cutting, no sucking. Nothing by mouth, and no pain medicine unless a doctor says so.', 'Quite anillos y ropa apretada. Sin torniquete, sin hielo, sin cortar y sin chupar. Nada por la boca, y sin medicinas para el dolor a menos que lo diga un médico.'],
        ["Don't touch the snake, not even a dead one. It can still bite. A photo from a distance helps the doctors.", 'No toque la serpiente, ni siquiera muerta. Todavía puede morder. Una foto desde lejos ayuda a los médicos.']
      ],
      ['heading', 'Dog, cat, bat or another animal', 'Perro, gato, murciélago u otro animal'],
      ['text', 'Wash the wound well with soap and water, then get medical care. Shots can prevent rabies, but they have to start right away, before the first signs. You may need a tetanus shot, too.', 'Lave bien la herida con agua y jabón y busque atención médica. Las vacunas pueden evitar la rabia, pero deben empezar de inmediato, antes de los primeros síntomas. Quizá necesite también una vacuna contra el tétanos.'],
      ['heading', 'Tick', 'Garrapata'],
      ['steps',
        ["Take hold of it close to its head with tweezers and pull it straight out, slowly. Don't twist, burn or oil it.", 'Agárrela cerca de la cabeza con pinzas y jálela recto hacia afuera, despacio. No la gire, no la queme ni le ponga aceite.', 'tick'],
        ['Part of it stays in the skin? Get medical help and bring the tick in a jar.', '¿Queda una parte en la piel? Busque ayuda médica y lleve la garrapata en un frasco.'],
        ['Wash the spot and your hands. Get medical help if a rash, a fever, a headache or sore joints follow in the next 2 weeks.', 'Lave el lugar y sus manos. Busque ayuda médica si en las próximas 2 semanas hay sarpullido, fiebre, dolor de cabeza o de articulaciones.'],
        ["Call {emergency} for chest pain, a racing heart, a body part that can't move, a very bad headache or trouble breathing.", 'Llame al {emergency} si hay dolor de pecho, corazón muy acelerado, una parte del cuerpo que no se mueve, un dolor de cabeza muy fuerte o dificultad para respirar.']
      ]
    ],
    related: ['allergy', 'wounds'],
    sources: ['medline-snake', 'medline-animal', 'medline-rabies', 'medline-tick']
  },
  {
    id: 'heat', section: FA,
    title: ['Too hot: heat illness', 'Demasiado calor: golpe de calor'],
    summary: ['Confused or passed out in the heat is an emergency.', 'Confusión o desmayo con calor es una emergencia.'],
    keywords: ['heat', 'calor', 'sun', 'sol', 'heat stroke', 'golpe de calor', 'cramps', 'calambres', 'thirst', 'sed'],
    blocks: [
      ['warning', "Call {emergency} if the person is confused, passes out, has a seizure, has a very fast pulse or breathing, is hotter than 102 °F (38.9 °C) or doesn't get better.", 'Llame al {emergency} si la persona está confundida, se desmaya, tiene convulsiones, tiene el pulso o la respiración muy rápidos, tiene más de 102 °F (38.9 °C) o no mejora.'],
      ['text', 'First signs: heavy sweating, cramps, thirst, weakness, headache, dizziness, vomiting. In heat stroke, the sweating can stop.', 'Primeras señales: mucho sudor, calambres, sed, debilidad, dolor de cabeza, mareo, vómitos. En el golpe de calor, el sudor puede parar.'],
      ['steps',
        ['Bring the person to a cool place. Lay them down with the feet about 12 inches (30 cm) up.', 'Lleve a la persona a un lugar fresco. Acuéstela con los pies levantados unas 12 pulgadas (30 cm).', 'legs-up'],
        ['Cool the skin with wet cloths and fan it. Put cold packs on the neck, armpits and groin.', 'Refresque la piel con telas mojadas y abaníquela. Ponga compresas frías en el cuello, las axilas y la ingle.', 'cold-packs'],
        ['Alert? Let them sip half a cup (120 ml) of cool water or a sports drink every 15 minutes.', '¿Está alerta? Dele a sorbos media taza (120 ml) de agua fresca o bebida deportiva cada 15 minutos.'],
        ["Nothing to drink if they vomit or aren't awake. No fever medicine, no salt tablets, no alcohol or caffeine to drink, and no alcohol on the skin.", 'Nada de beber si vomita o no está despierta. Sin medicinas para la fiebre, sin tabletas de sal, sin bebidas con alcohol o cafeína, y sin alcohol en la piel.']
      ]
    ],
    related: ['extreme-heat'],
    sources: ['medline-heat']
  },
  {
    id: 'cold', section: FA,
    title: ['Too cold: hypothermia', 'Demasiado frío: hipotermia'],
    summary: ['Warm the middle of the body first.', 'Caliente primero el centro del cuerpo.'],
    keywords: ['cold', 'frío', 'hypothermia', 'hipotermia', 'shivering', 'escalofríos', 'freezing'],
    blocks: [
      ['warning', 'Call {emergency} as soon as you suspect it.', 'Llame al {emergency} en cuanto lo sospeche.'],
      ['text', "Signs: shivering that doesn't stop, pale and cold skin, being sleepy, confused or clumsy. In the worst cold the shivering can stop.", 'Señales: escalofríos que no paran, piel pálida y fría, sueño, confusión o torpeza. Con el peor frío, los escalofríos pueden parar.'],
      ['steps',
        ["Bring the person inside. Can't? Get them out of the wind, with something between them and the cold ground. Take off wet clothes. Wrap them in dry blankets, the head and neck too.", 'Lleve a la persona adentro. ¿No puede? Protéjala del viento y ponga algo entre ella y el suelo frío. Quítele la ropa mojada. Envuélvala en mantas secas, también la cabeza y el cuello.'],
        ['Warm the neck, chest and groin with warm cloths or your own body. No hot water, no heating pad, no heat lamp.', 'Caliente el cuello, el pecho y la ingle con telas tibias o con su propio cuerpo. Sin agua caliente, almohadilla térmica ni lámpara de calor.', 'warm-packs'],
        ['Alert and able to swallow? Give warm, sweet drinks. No alcohol.', '¿Está alerta y puede tragar? Dele bebidas tibias y dulces. Sin alcohol.'],
        ['If they are badly chilled, let them move as little as possible.', 'Si está muy fría, que se mueva lo menos posible.'],
        ["Somebody who lies still in the cold may be alive. Fewer than 6 breaths a minute? Give rescue breaths. No answer and no breathing? Start CPR.", 'Alguien inmóvil en el frío puede estar vivo. ¿Menos de 6 respiraciones por minuto? Dele respiraciones de rescate. ¿No responde y no respira? Empiece la RCP.']
      ]
    ],
    related: ['frostbite', 'winter'],
    sources: ['medline-cold']
  },
  {
    id: 'frostbite', section: FA,
    title: ['Frostbite', 'Congelación'],
    summary: ["Don't rub it, and don't let it freeze again.", 'No la frote ni deje que se congele otra vez.'],
    keywords: ['frostbite', 'congelación', 'fingers', 'dedos', 'numb', 'sin sensibilidad', 'cold', 'frío'],
    blocks: [
      ['text', 'Signs: pins and needles, then no feeling. Hard, pale, cold skin, mostly on hands, feet, nose and ears.', 'Señales: hormigueo y luego falta de sensibilidad. Piel dura, pálida y fría, sobre todo en manos, pies, nariz y orejas.'],
      ['steps',
        ['Is the whole body too cold? Treat that first.', '¿Todo el cuerpo está demasiado frío? Atienda eso primero.'],
        ["Can you get medical help soon? Take off wet clothes and rings, wrap the part in a clean, dry dressing (sterile if you have one), also between fingers and toes, and go. Don't warm it yourself.", '¿Puede llegar pronto a la ayuda médica? Quite la ropa mojada y los anillos, envuelva la parte en un vendaje limpio y seco (estéril si tiene), también entre los dedos, y vaya. No la caliente usted.'],
        ["Only if help is far away and the part can't freeze again: soak it in warm water, never hot, at 104 to 108 °F (40 to 42 °C), for 15 to 30 minutes, and keep the water moving. It will burn and swell. Stop when the skin is soft and the feeling is back, then keep the part still.", 'Solo si la ayuda está lejos y la parte no puede volver a congelarse: remójela en agua tibia, nunca caliente, de 104 a 108 °F (40 a 42 °C), de 15 a 30 minutos, y mueva el agua. Va a arder y a hincharse. Pare cuando la piel esté suave y haya vuelto la sensibilidad, y después no mueva esa parte.', 'warm-soak'],
        ["Don't rub it, and don't hold it to a fire or a heater. Leave blisters alone. Give warm drinks.", 'No la frote ni la acerque a un fuego o un calentador. No toque las ampollas. Dele bebidas tibias.'],
        ["Get medical help if the feeling or the color doesn't come back, or if a fever or pus follows.", 'Busque ayuda médica si no vuelven la sensibilidad o el color, o si después hay fiebre o pus.']
      ]
    ],
    related: ['cold'],
    sources: ['medline-frostbite']
  },
  {
    id: 'diarrhea', section: FA,
    title: ['Diarrhea and vomiting', 'Diarrea y vómitos'],
    summary: ['The danger is losing too much water.', 'El peligro es perder demasiada agua.'],
    keywords: ['diarrhea', 'diarrea', 'vomit', 'vómito', 'dehydration', 'deshidratación', 'stomach', 'estómago'],
    blocks: [
      ['steps',
        ['Drink 8 to 10 glasses of clear fluids a day, and at least 1 more cup (240 ml) after every loose stool. Eat something salty, too.', 'Beba de 8 a 10 vasos de líquidos claros al día, y al menos 1 taza más (240 ml) después de cada evacuación suelta. Coma también algo salado.'],
        ['Children need plenty to drink too: water, broth or a rehydration drink from the store. Ask their doctor what to give.', 'Los niños también necesitan beber mucho: agua, caldo o una bebida de rehidratación de la tienda. Pregunte a su médico qué darles.'],
        ['Babies go on with breast milk or formula. Ask a doctor before you give a baby a rehydration drink. Older people and people with diabetes, kidney disease or a weak immune system should ask first, too.', 'Los bebés siguen con leche materna o fórmula. Pregunte a un médico antes de darle a un bebé una bebida de rehidratación. Las personas mayores y las personas con diabetes, enfermedad de los riñones o defensas bajas también deben preguntar antes.'],
        ['No medicine against diarrhea for babies and children, or with a fever or blood in the stool.', 'Sin medicinas contra la diarrea para bebés y niños, ni si hay fiebre o sangre en las heces.'],
        ['Wash your hands with soap after the bathroom and before you touch food.', 'Lávese las manos con jabón después de ir al baño y antes de tocar comida.']
      ],
      ['warning', "Get medical help for blood or mucus in the stool, a strange color or smell, a fever that doesn't go away, vomiting, belly pain that doesn't stop, or if it isn't better after 2 days for a child or 5 days for an adult.", 'Busque ayuda médica si hay sangre o moco en las heces, un color u olor extraño, fiebre que no baja, vómitos, dolor de abdomen que no para, o si no mejora en 2 días en un niño o en 5 días en un adulto.'],
      ['text', "Signs of losing too much water: strong thirst, a dry mouth, little or dark urine, tiredness, dizziness, sunken eyes. In small children also: no wet diaper for 3 hours, no tears, a sunken soft spot on the head, sleepiness. Get medical help for these, too.", 'Señales de perder demasiada agua: mucha sed, boca seca, poca orina o de color oscuro, cansancio, mareo, ojos hundidos. En niños pequeños también: ningún pañal mojado en 3 horas, llorar sin lágrimas, la parte blanda de la cabeza hundida, mucho sueño. Busque ayuda médica también por esto.']
    ],
    related: ['water-safe'],
    sources: ['medline-diarrhea', 'niddk-diarrhea', 'niddk-diarrhea-signs']
  }
];
