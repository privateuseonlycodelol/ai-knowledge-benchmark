// Curated city facts: vivid, place-specific knowledge a traveler or
// resident would actually use. Unlike the auto-generated metadata pools,
// every entry here is a well-established consensus fact chosen by hand
// (the same curated-panel pattern as WEATHER_PANEL). Items generated from
// this list ask the reverse identification (dish/museum/park -> city), so
// no superlative ("biggest", "most prominent") claim is itself under test.
//
// Dish origins are included only where the origin city is consensus
// (no contested claims such as bagels, baklava, or croissants).

export interface CityFact {
  city: string;
  country: string;
  signatureDish?: { name: string; originCity: string };
  prominentMuseum?: string;
  famousPark?: string;
  travelerTransit?: {
    smartCard?: string;
    airportTrainLine?: { line: string; airport: string; qualifier?: string };
    loopLine?: string;
  };
}

export const CITY_FACTS: CityFact[] = [
  // Europe
  { city: "Paris", country: "France", prominentMuseum: "Musée d'Orsay", famousPark: "Bois de Boulogne" , travelerTransit: { smartCard: "Navigo", airportTrainLine: { line: "RER B", airport: "Charles de Gaulle" } } },
  { city: "London", country: "United Kingdom", prominentMuseum: "National Gallery", famousPark: "Hyde Park" , signatureDish: { name: "pie and mash", originCity: "London" } , travelerTransit: { smartCard: "Oyster card", airportTrainLine: { line: "Piccadilly line", airport: "Heathrow", qualifier: "Underground" }, loopLine: "Circle line" } },
  { city: "Florence", country: "Italy", signatureDish: { name: "bistecca alla fiorentina", originCity: "Florence" }, prominentMuseum: "Uffizi Galleries", famousPark: "Boboli Gardens" },
  { city: "Rome", country: "Italy", signatureDish: { name: "carbonara", originCity: "Rome" }, prominentMuseum: "Galleria Borghese", famousPark: "Villa Borghese" , travelerTransit: { airportTrainLine: { line: "Leonardo Express", airport: "Rome Fiumicino" } } },
  { city: "Naples", country: "Italy", signatureDish: { name: "Neapolitan pizza", originCity: "Naples" }, prominentMuseum: "Museo di Capodimonte", famousPark: "Parco Virgiliano" },
  { city: "Bologna", country: "Italy", signatureDish: { name: "ragù alla bolognese", originCity: "Bologna" }, prominentMuseum: "Pinacoteca Nazionale di Bologna", famousPark: "Giardini Margherita" },
  { city: "Venice", country: "Italy", prominentMuseum: "Gallerie dell'Accademia di Venezia", famousPark: "Giardini della Biennale" , signatureDish: { name: "risotto al nero di seppia (black risotto)", originCity: "Venice" } },
  { city: "Madrid", country: "Spain", signatureDish: { name: "cocido madrileño", originCity: "Madrid" }, prominentMuseum: "Museo del Prado", famousPark: "El Retiro Park" , travelerTransit: { airportTrainLine: { line: "Metro Line 8", airport: "Adolfo Suárez Madrid–Barajas" } } },
  { city: "Barcelona", country: "Spain", prominentMuseum: "Museu Picasso", famousPark: "Ciutadella Park" },
  { city: "Valencia", country: "Spain", signatureDish: { name: "paella", originCity: "Valencia" }, prominentMuseum: "Museu de Belles Arts de València", famousPark: "Turia Gardens" },
  { city: "Amsterdam", country: "Netherlands", prominentMuseum: "Rijksmuseum", famousPark: "Vondelpark" , travelerTransit: { smartCard: "OV-chipkaart" } },
  { city: "Vienna", country: "Austria", signatureDish: { name: "Wiener schnitzel", originCity: "Vienna" }, prominentMuseum: "Kunsthistorisches Museum", famousPark: "Schönbrunn Palace Gardens" , travelerTransit: { airportTrainLine: { line: "City Airport Train", airport: "Vienna International" } } },
  { city: "Berlin", country: "Germany", signatureDish: { name: "currywurst", originCity: "Berlin" }, prominentMuseum: "Gemäldegalerie", famousPark: "Tiergarten" , travelerTransit: { loopLine: "Ringbahn" } },
  { city: "Budapest", country: "Hungary", signatureDish: { name: "Dobos torte", originCity: "Budapest" }, prominentMuseum: "Museum of Fine Arts, Budapest", famousPark: "Városliget (City Park)" },
  { city: "Prague", country: "Czechia", prominentMuseum: "National Gallery Prague", famousPark: "Stromovka Park" },
  { city: "Krakow", country: "Poland", signatureDish: { name: "obwarzanek krakowski", originCity: "Krakow" }, prominentMuseum: "National Museum, Kraków", famousPark: "Błonie Park" },
  { city: "Brussels", country: "Belgium", signatureDish: { name: "Brussels waffle", originCity: "Brussels" }, prominentMuseum: "Royal Museums of Fine Arts of Belgium", famousPark: "Bois de la Cambre" },
  { city: "Ghent", country: "Belgium", signatureDish: { name: "waterzooi", originCity: "Ghent" }, prominentMuseum: "Museum of Fine Arts, Ghent", famousPark: "Citadelpark" },
  { city: "Copenhagen", country: "Denmark", prominentMuseum: "Statens Museum for Kunst", famousPark: "King's Garden (Kongens Have)" , travelerTransit: { smartCard: "Rejsekort" } },
  { city: "Stockholm", country: "Sweden", prominentMuseum: "Nationalmuseum", famousPark: "Djurgården" , travelerTransit: { smartCard: "SL Access card", airportTrainLine: { line: "Arlanda Express", airport: "Arlanda" } } },
  { city: "Oslo", country: "Norway", prominentMuseum: "National Museum, Oslo", famousPark: "Frogner Park" , travelerTransit: { airportTrainLine: { line: "Flytoget", airport: "Gardermoen" } } },
  { city: "Helsinki", country: "Finland", prominentMuseum: "Ateneum Art Museum", famousPark: "Helsinki Central Park" , travelerTransit: { airportTrainLine: { line: "Ring Rail Line", airport: "Helsinki-Vantaa" } } },
  { city: "Dublin", country: "Ireland", signatureDish: { name: "Dublin coddle", originCity: "Dublin" }, prominentMuseum: "National Gallery of Ireland", famousPark: "Phoenix Park" , travelerTransit: { smartCard: "Leap Card" } },
  { city: "Edinburgh", country: "United Kingdom", prominentMuseum: "National Gallery of Scotland", famousPark: "Holyrood Park" },
  { city: "Lisbon", country: "Portugal", signatureDish: { name: "bacalhau à brás", originCity: "Lisbon" }, prominentMuseum: "Museu Nacional de Arte Antiga", famousPark: "Monsanto Forest Park" , travelerTransit: { smartCard: "Lisboa Viva", airportTrainLine: { line: "Red Line (Linha Vermelha)", airport: "Humberto Delgado (Lisbon)" } } },
  { city: "Porto", country: "Portugal", signatureDish: { name: "francesinha", originCity: "Porto" }, prominentMuseum: "Serralves Museum", famousPark: "Palácio de Cristal Gardens" },
  { city: "Athens", country: "Greece", prominentMuseum: "National Archaeological Museum, Athens", famousPark: "Pedion tou Areos" , travelerTransit: { smartCard: "ATH.ENA card", airportTrainLine: { line: "Metro Line 3", airport: "Athens International" } } },
  { city: "Istanbul", country: "Türkiye", prominentMuseum: "Istanbul Modern", famousPark: "Yıldız Park" , travelerTransit: { smartCard: "Istanbulkart", airportTrainLine: { line: "M11 metro line", airport: "Istanbul Airport" } } },
  { city: "Cairo", country: "Egypt", prominentMuseum: "Egyptian Museum", famousPark: "Al-Azhar Park" , signatureDish: { name: "koshary", originCity: "Cairo" } },
  { city: "Cape Town", country: "South Africa", signatureDish: { name: "bobotie", originCity: "Cape Town" }, prominentMuseum: "Iziko South African National Gallery", famousPark: "Company's Garden" },
  // Americas
  { city: "New York City", country: "United States", prominentMuseum: "Metropolitan Museum of Art", famousPark: "Central Park" },
  { city: "Los Angeles", country: "United States", signatureDish: { name: "French dip sandwich", originCity: "Los Angeles" }, prominentMuseum: "Los Angeles County Museum of Art", famousPark: "Griffith Park" },
  { city: "San Francisco", country: "United States", signatureDish: { name: "sourdough bread", originCity: "San Francisco" }, prominentMuseum: "San Francisco Museum of Modern Art", famousPark: "Golden Gate Park" , travelerTransit: { smartCard: "Clipper card", airportTrainLine: { line: "BART", airport: "San Francisco International" } } },
  { city: "Chicago", country: "United States", signatureDish: { name: "deep-dish pizza", originCity: "Chicago" }, prominentMuseum: "Art Institute of Chicago", famousPark: "Lincoln Park" , travelerTransit: { smartCard: "Ventra", airportTrainLine: { line: "Blue Line", airport: "O'Hare", qualifier: "CTA" } } },
  { city: "Boston", country: "United States", signatureDish: { name: "Boston baked beans", originCity: "Boston" }, prominentMuseum: "Museum of Fine Arts, Boston", famousPark: "Boston Common" , travelerTransit: { smartCard: "CharlieCard", airportTrainLine: { line: "Silver Line SL1", airport: "Logan International" } } },
  { city: "Philadelphia", country: "United States", signatureDish: { name: "cheesesteak", originCity: "Philadelphia" }, prominentMuseum: "Philadelphia Museum of Art", famousPark: "Fairmount Park" , travelerTransit: { smartCard: "SEPTA Key" } },
  { city: "Washington, D.C.", country: "United States", signatureDish: { name: "half-smoke", originCity: "Washington, D.C." }, prominentMuseum: "National Gallery of Art", famousPark: "Rock Creek Park" , travelerTransit: { smartCard: "SmarTrip", airportTrainLine: { line: "Silver Line", airport: "Washington Dulles International", qualifier: "Metro" } } },
  { city: "New Orleans", country: "United States", signatureDish: { name: "po'boy", originCity: "New Orleans" }, prominentMuseum: "New Orleans Museum of Art", famousPark: "City Park" },
  { city: "Nashville", country: "United States", signatureDish: { name: "Nashville hot chicken", originCity: "Nashville" }, prominentMuseum: "Frist Art Museum", famousPark: "Centennial Park" },
  { city: "Toronto", country: "Canada", signatureDish: { name: "peameal bacon sandwich", originCity: "Toronto" }, prominentMuseum: "Art Gallery of Ontario", famousPark: "High Park" , travelerTransit: { smartCard: "Presto card", airportTrainLine: { line: "UP Express", airport: "Toronto Pearson" } } },
  { city: "Vancouver", country: "Canada", prominentMuseum: "Vancouver Art Gallery", famousPark: "Stanley Park" , travelerTransit: { smartCard: "Compass Card" } },
  { city: "Montreal", country: "Canada", prominentMuseum: "Montreal Museum of Fine Arts", famousPark: "Mount Royal Park" , signatureDish: { name: "Montreal smoked meat", originCity: "Montreal" } , travelerTransit: { smartCard: "OPUS card" } },
  { city: "Mexico City", country: "Mexico", signatureDish: { name: "tacos al pastor", originCity: "Mexico City" }, prominentMuseum: "Museo Nacional de Arte", famousPark: "Chapultepec Park" , travelerTransit: { airportTrainLine: { line: "Metro Line 5", airport: "Mexico City International" } } },
  { city: "Oaxaca", country: "Mexico", signatureDish: { name: "mole negro", originCity: "Oaxaca" } },
  { city: "Guadalajara", country: "Mexico", signatureDish: { name: "torta ahogada", originCity: "Guadalajara" }, famousPark: "Parque Agua Azul" },
  { city: "Havana", country: "Cuba", prominentMuseum: "Museo Nacional de Bellas Artes de La Habana" },
  { city: "Bogotá", country: "Colombia", signatureDish: { name: "ajiaco bogotano", originCity: "Bogotá" }, prominentMuseum: "Museo Nacional de Colombia", famousPark: "Simón Bolívar Metropolitan Park" , travelerTransit: { smartCard: "TuLlave card" } },
  { city: "Medellín", country: "Colombia", signatureDish: { name: "bandeja paisa", originCity: "Medellín" } },
  { city: "Lima", country: "Peru", prominentMuseum: "Museo de Arte de Lima" },
  { city: "Santiago", country: "Chile", prominentMuseum: "Museo Nacional de Bellas Artes, Santiago", famousPark: "O'Higgins Park" , travelerTransit: { smartCard: "Bip! card" } },
  { city: "Buenos Aires", country: "Argentina", prominentMuseum: "Museo Nacional de Bellas Artes", famousPark: "Palermo Woods (Bosques de Palermo)" , travelerTransit: { smartCard: "SUBE card" } },
  { city: "Rio de Janeiro", country: "Brazil", prominentMuseum: "Museu de Arte Moderna (MAM Rio)", famousPark: "Tijuca Forest" , travelerTransit: { smartCard: "RioCard" } },
  { city: "São Paulo", country: "Brazil", prominentMuseum: "São Paulo Museum of Art (MASP)", famousPark: "Ibirapuera Park" , travelerTransit: { smartCard: "Bilhete Único" } },
  { city: "Salvador", country: "Brazil", signatureDish: { name: "acarajé", originCity: "Salvador" }, prominentMuseum: "Museu de Arte Moderna da Bahia" },
  // Asia and Oceania
  { city: "Tokyo", country: "Japan", signatureDish: { name: "Edomae sushi", originCity: "Tokyo" }, prominentMuseum: "Tokyo National Museum", famousPark: "Ueno Park" , travelerTransit: { smartCard: "Suica", loopLine: "Yamanote Line" } },
  { city: "Kyoto", country: "Japan", prominentMuseum: "Kyoto National Museum", famousPark: "Maruyama Park" },
  { city: "Osaka", country: "Japan", signatureDish: { name: "takoyaki", originCity: "Osaka" }, prominentMuseum: "Osaka City Museum of Fine Arts", famousPark: "Tennoji Park" , travelerTransit: { smartCard: "ICOCA", loopLine: "Osaka Loop Line" } },
  { city: "Kurume", country: "Japan", signatureDish: { name: "tonkotsu ramen", originCity: "Kurume" } },
  { city: "Seoul", country: "South Korea", signatureDish: { name: "seolleongtang", originCity: "Seoul" }, prominentMuseum: "National Museum of Korea", famousPark: "Namsan Park" , travelerTransit: { smartCard: "T-money", airportTrainLine: { line: "AREX", airport: "Incheon International" }, loopLine: "Seoul Metro Line 2" } },
  { city: "Busan", country: "South Korea", signatureDish: { name: "milmyeon", originCity: "Busan" }, famousPark: "Taejongdae Park" },
  { city: "Beijing", country: "China", signatureDish: { name: "Peking duck", originCity: "Beijing" }, prominentMuseum: "Palace Museum", famousPark: "Chaoyang Park" , travelerTransit: { smartCard: "Beijing Transit Card (Yikatong)", loopLine: "Beijing Metro Line 2" } },
  { city: "Shanghai", country: "China", signatureDish: { name: "xiaolongbao (soup dumplings)", originCity: "Shanghai" }, prominentMuseum: "Shanghai Museum", famousPark: "Century Park" , travelerTransit: { airportTrainLine: { line: "Shanghai Maglev", airport: "Pudong International" } } },
  { city: "Xi'an", country: "China", signatureDish: { name: "biangbiang noodles", originCity: "Xi'an" }, prominentMuseum: "Shaanxi History Museum", famousPark: "Xingqing Palace Park" , travelerTransit: { airportTrainLine: { line: "Metro Line 14", airport: "Xi'an Xianyang International" } } },
  { city: "Chengdu", country: "China", signatureDish: { name: "mapo tofu", originCity: "Chengdu" }, prominentMuseum: "Chengdu Museum" },
  { city: "Taipei", country: "Taiwan", signatureDish: { name: "beef noodle soup", originCity: "Taipei" }, prominentMuseum: "National Palace Museum", famousPark: "Da'an Forest Park" , travelerTransit: { smartCard: "EasyCard", airportTrainLine: { line: "Taoyuan Airport MRT", airport: "Taoyuan International" } } },
  { city: "Hong Kong", country: "China", prominentMuseum: "Hong Kong Museum of Art", famousPark: "Hong Kong Park" , signatureDish: { name: "Hong Kong egg tart", originCity: "Hong Kong" } , travelerTransit: { smartCard: "Octopus card", airportTrainLine: { line: "Airport Express", airport: "Hong Kong International" } } },
  { city: "Bangkok", country: "Thailand", signatureDish: { name: "pad thai", originCity: "Bangkok" }, prominentMuseum: "National Museum Bangkok", famousPark: "Lumpini Park" , travelerTransit: { smartCard: "Rabbit Card", airportTrainLine: { line: "Airport Rail Link", airport: "Suvarnabhumi" } } },
  { city: "Hanoi", country: "Vietnam", signatureDish: { name: "phở", originCity: "Hanoi" }, prominentMuseum: "Vietnam National Museum of Fine Arts", famousPark: "Reunification Park (Thống Nhất)" },
  { city: "Kuala Lumpur", country: "Malaysia", prominentMuseum: "National Art Gallery Malaysia", famousPark: "KLCC Park" , travelerTransit: { smartCard: "Touch 'n Go", airportTrainLine: { line: "KLIA Ekspres", airport: "Kuala Lumpur International" } } },
  { city: "Singapore", country: "Singapore", signatureDish: { name: "chili crab", originCity: "Singapore" }, prominentMuseum: "National Gallery Singapore", famousPark: "Gardens by the Bay" , travelerTransit: { smartCard: "EZ-Link", airportTrainLine: { line: "East West Line", airport: "Changi" }, loopLine: "Circle Line" } },
  { city: "Jakarta", country: "Indonesia", prominentMuseum: "National Museum of Indonesia", famousPark: "Tebet Eco Park" },
  { city: "Manila", country: "Philippines", prominentMuseum: "National Museum of Fine Arts", famousPark: "Rizal Park" , travelerTransit: { smartCard: "beep card" } },
  { city: "Delhi", country: "India", signatureDish: { name: "butter chicken", originCity: "Delhi" }, prominentMuseum: "National Gallery of Modern Art, New Delhi", famousPark: "Lodhi Gardens" , travelerTransit: { airportTrainLine: { line: "Airport Express Line", airport: "Indira Gandhi International", qualifier: "Delhi Metro" } } },
  { city: "Mumbai", country: "India", signatureDish: { name: "vada pav", originCity: "Mumbai" }, prominentMuseum: "Chhatrapati Shivaji Maharaj Vastu Sangrahalam", famousPark: "Sanjay Gandhi National Park" },
  { city: "Kolkata", country: "India", prominentMuseum: "Indian Museum", famousPark: "Maidan" },
  { city: "Bengaluru", country: "India", prominentMuseum: "National Gallery of Modern Art, Bengaluru", famousPark: "Cubbon Park" },
  { city: "Hyderabad", country: "India", signatureDish: { name: "Hyderabadi biryani", originCity: "Hyderabad" }, prominentMuseum: "Salar Jung Museum", famousPark: "KBR National Park" },
  { city: "Sydney", country: "Australia", prominentMuseum: "Art Gallery of New South Wales", famousPark: "Royal Botanic Garden, Sydney" , travelerTransit: { smartCard: "Opal card", airportTrainLine: { line: "T8 Airport Link", airport: "Sydney Kingsford Smith" } } },
  { city: "Melbourne", country: "Australia", prominentMuseum: "National Gallery of Victoria", famousPark: "Royal Park, Melbourne" , travelerTransit: { smartCard: "myki" } },
  { city: "Auckland", country: "New Zealand", prominentMuseum: "Auckland Museum", famousPark: "Auckland Domain" , travelerTransit: { smartCard: "AT HOP card" } },
  { city: "Wellington", country: "New Zealand", prominentMuseum: "Te Papa Tongarewa (Museum of New Zealand)" , travelerTransit: { smartCard: "Snapper card" } },
  { city: "Jeonju", country: "South Korea", signatureDish: { name: "bibimbap", originCity: "Jeonju" } },
  { city: "Guangzhou", country: "China", signatureDish: { name: "dim sum", originCity: "Guangzhou" }, prominentMuseum: "Guangdong Museum", famousPark: "Yuexiu Park", travelerTransit: { smartCard: "Yang Cheng Tong" } },
  { city: "Ho Chi Minh City", country: "Vietnam", signatureDish: { name: "bánh mì", originCity: "Ho Chi Minh City" }, prominentMuseum: "Museum of Vietnamese History, Ho Chi Minh City", famousPark: "Tao Dan Park" },
];
