"""The cricket a player starts in, below his state or league side: eight real places or clubs for every side, and what
their league is called. Only the names are real: there is no data on this cricket, so the men are made up
(engine/pathway.py).

India: districts of the state. Where a side has fewer than eight, or is not a place, what it does have: talukas (Goa),
communes (Puducherry), sectors (Chandigarh), suburbs (Mumbai), towns (Sikkim, Baroda), zones (Railways), commands
(Services). Hyderabad's side is Telangana's. Elsewhere: the clubs of the local premier leagues (Australia, England, New
Zealand's cities), New Zealand's district associations, districts (Pakistan, Sri Lanka, Bangladesh), towns and suburbs
(South Africa), parishes, regions and villages (West Indies).

Every name was looked up in December 2026: Wikipedia's lists of districts, of each league's clubs and of suburbs, and
for New Zealand's cities, Hobart and Islamabad's zones the associations' own pages and local news. A side that is not here (a franchise
renamed since) gets the plain names of OTHER."""
from __future__ import annotations

import re

OTHER = ("North District", "South District", "East District", "West District", "Central District", "City District",
         "Riverside District", "Hill District")

# nation -> what the league of these sides is called; LEAGUES_OF: the sides where it is something else
LEAGUES = {"India": "District League", "Australia": "Premier Cricket", "England": "County Club League", "New Zealand": "Club League",
           "Pakistan": "District League", "Bangladesh": "District League", "Sri Lanka": "District League",
           "South Africa": "Local League", "West Indies": "Parish League"}
LEAGUES_OF = {"Mumbai": "City League", "Chandigarh": "City League", "Railways": "Zonal League", "Services": "Commands League",
              "Goa": "Taluka League", "Puducherry": "Commune League", "Central Districts": "District League",
              "Northern Districts": "District League", "Guyana Amazon Warriors": "Regional League",
              "Trinbago Knight Riders": "Regional League", "St Lucia Kings": "District League",
              "Antigua and Barbuda Falcons": "Village League"}

_SIDES = {
    "India": {
        "Andhra": "Visakhapatnam, Guntur, Krishna, Chittoor, Kurnool, Nellore, Srikakulam, East Godavari",
        "Arunachal Pradesh": "Papum Pare, Tawang, West Kameng, East Siang, West Siang, Lohit, Changlang, Tirap",
        "Assam": "Kamrup, Dibrugarh, Jorhat, Cachar, Nagaon, Tinsukia, Sivasagar, Sonitpur",
        "Baroda": "Vadodara, Dabhoi, Padra, Karjan, Savli, Panchmahal, Dahod, Chhota Udaipur",
        "Bengal": "Kolkata, Howrah, Hooghly, Nadia, Murshidabad, Birbhum, Darjeeling, Jalpaiguri",
        "Bihar": "Patna, Gaya, Bhagalpur, Muzaffarpur, Darbhanga, Purnia, Samastipur, Begusarai",
        "Chandigarh": "Sector 10, Sector 16, Sector 17, Sector 19, Sector 22, Sector 26, Sector 36, Mani Majra",
        "Chhattisgarh": "Raipur, Bilaspur, Durg, Korba, Rajnandgaon, Bastar, Raigarh, Dhamtari",
        "Delhi": "New Delhi, North Delhi, South Delhi, East Delhi, West Delhi, Central Delhi, North West Delhi, South West Delhi",
        "Goa": "Bardez, Bicholim, Canacona, Mormugao, Pernem, Ponda, Salcette, Tiswadi",
        "Gujarat": "Ahmedabad, Surat, Gandhinagar, Anand, Kheda, Mehsana, Bharuch, Valsad",
        "Haryana": "Rohtak, Gurugram, Faridabad, Hisar, Karnal, Panipat, Ambala, Bhiwani",
        "Himachal Pradesh": "Kangra, Shimla, Mandi, Solan, Una, Hamirpur, Bilaspur, Kullu",
        "Hyderabad": "Hyderabad, Ranga Reddy, Warangal, Karimnagar, Khammam, Nizamabad, Mahbubnagar, Nalgonda",
        "Jammu & Kashmir": "Srinagar, Jammu, Anantnag, Baramulla, Pulwama, Udhampur, Kathua, Doda",
        "Jharkhand": "Ranchi, Dhanbad, Bokaro, East Singhbhum, Hazaribag, Deoghar, Giridih, Palamu",
        "Karnataka": "Bangalore Urban, Mysore, Dharwad, Belagavi, Shimoga, Tumakuru, Hassan, Raichur",
        "Kerala": "Thiruvananthapuram, Ernakulam, Kozhikode, Thrissur, Kannur, Alappuzha, Palakkad, Wayanad",
        "Madhya Pradesh": "Indore, Bhopal, Gwalior, Jabalpur, Ujjain, Rewa, Sagar, Hoshangabad",
        "Maharashtra": "Pune, Nashik, Kolhapur, Solapur, Satara, Sangli, Jalgaon, Ratnagiri",
        "Manipur": "Imphal East, Imphal West, Thoubal, Bishnupur, Churachandpur, Senapati, Ukhrul, Kakching",
        "Meghalaya": "East Khasi Hills, West Khasi Hills, Ri-Bhoi, West Garo Hills, East Garo Hills, South Garo Hills, West Jaintia Hills, East Jaintia Hills",
        "Mizoram": "Aizawl, Lunglei, Champhai, Kolasib, Serchhip, Mamit, Lawngtlai, Saiha",
        "Mumbai": "Dadar, Bandra, Andheri, Borivali, Kandivali, Mulund, Chembur, Matunga",
        "Nagaland": "Dimapur, Kohima, Mokokchung, Tuensang, Wokha, Mon, Phek, Zunheboto",
        "Odisha": "Cuttack, Khordha, Puri, Sambalpur, Ganjam, Balasore, Sundargarh, Mayurbhanj",
        "Puducherry": "Puducherry, Ariyankuppam, Bahour, Villianur, Nettapakkam, Mannadipet, Karaikal, Yanam",
        "Punjab": "Amritsar, Ludhiana, Jalandhar, Patiala, Bathinda, Hoshiarpur, Gurdaspur, Kapurthala",
        "Railways": "Central Railway, Western Railway, Northern Railway, Southern Railway, Eastern Railway, South Central Railway, North Central Railway, East Coast Railway",
        "Rajasthan": "Jaipur, Jodhpur, Udaipur, Kota, Ajmer, Bikaner, Alwar, Nagaur",
        "Saurashtra": "Rajkot, Jamnagar, Bhavnagar, Junagadh, Porbandar, Amreli, Surendranagar, Kutch",
        "Services": "Northern Command, Southern Command, Eastern Command, Western Command, Central Command, South Western Command, Navy, Air Force",
        "Sikkim": "Gangtok, Namchi, Mangan, Gyalshing, Pakyong, Soreng, Rangpo, Singtam",
        "Tamil Nadu": "Chennai, Coimbatore, Madurai, Salem, Tiruchirappalli, Tirunelveli, Vellore, Dindigul",
        "Tripura": "West Tripura, South Tripura, North Tripura, Dhalai, Gomati, Khowai, Sepahijala, Unakoti",
        "Uttar Pradesh": "Lucknow, Kanpur Nagar, Agra, Meerut, Varanasi, Prayagraj, Ghaziabad, Moradabad",
        "Uttarakhand": "Dehradun, Haridwar, Nainital, Udham Singh Nagar, Almora, Pithoragarh, Pauri Garhwal, Tehri Garhwal",
        "Vidarbha": "Nagpur, Amravati, Akola, Chandrapur, Wardha, Yavatmal, Buldhana, Gondia"},
    "Australia": {
        "Adelaide Strikers": "Adelaide, East Torrens, Glenelg, Kensington, Port Adelaide, Sturt, Tea Tree Gully, West Torrens",
        "Brisbane Heat": "Northern Suburbs, South Brisbane, Toombul, Valley, Western Suburbs, Wynnum Manly, Gold Coast, Ipswich",
        "Hobart Hurricanes": "Clarence, Glenorchy, Kingborough, Lindisfarne, New Town, North Hobart, Sandy Bay, University",
        "Melbourne Renegades": "Carlton, Essendon, Footscray, Geelong, Greenvale, Northcote, Melbourne, University",
        "Melbourne Stars": "Prahran, Richmond, St Kilda, Camberwell, Dandenong, Ringwood, Kingston Hawthorn, Frankston Peninsula",
        "Perth Scorchers": "Fremantle, Gosnells, Joondalup, Melville, Perth, Scarborough, Wanneroo, Willetton",
        "Sydney Sixers": "Eastern Suburbs, Gordon, Manly Warringah, Mosman, North Sydney, Randwick Petersham, St George, Sutherland",
        "Sydney Thunder": "Bankstown, Blacktown, Campbelltown-Camden, Fairfield-Liverpool, Hawkesbury, Parramatta, Penrith, Western Suburbs"},
    "England": {
        "Birmingham Bears": "Moseley, Harborne, Berkswell, Leamington Spa, Kenilworth Wardens, Knowle and Dorridge, Aston Manor, Attock",
        "Derbyshire": "Ockbrook and Borrowash, Alvaston and Boulton, Denby, Sandiacre Town, Spondon, Chesterfield, Swarkestone, Ticknall",
        "Durham": "Chester-le-Street, Sunderland, Stockton, Burnmoor, Hetton Lyons, Eppleton, Felling, South Shields",
        "Essex": "Chelmsford, Wanstead, Colchester and East Essex, Brentwood, Hornchurch, Chingford, Ilford, Saffron Walden",
        "Glamorgan": "Cardiff, Swansea, Neath, Ammanford, Bridgend Town, St Fagans, Mumbles, Pontarddulais",
        "Gloucestershire": "Frocester, Cheltenham, Stroud, Lydney, Bristol, Downend, Hanham, Bedminster",
        "Hampshire": "Havant, Lymington, Winchester, Burridge, Hursley Park, Trojans, Portsmouth, St Cross Symondians",
        "Kent": "Ashford, Dartford, Gravesend, Sevenoaks Vine, Tunbridge Wells, Bromley, Bexley, Folkestone",
        "Lancashire": "Accrington, Burnley, Nelson, Rawtenstall, Rochdale, Bacup, Liverpool, Southport and Birkdale",
        "Leicestershire": "Barrow Town, Kibworth, Leicester Ivanhoe, Loughborough Town, Lutterworth, Market Harborough, Sileby Town, Rothley Park",
        "Middlesex": "Ealing, Hampstead, Southgate, Teddington, Finchley, Stanmore, Richmond, Hornsey",
        "Northamptonshire": "Finedon Dolben, Peterborough Town, Kettering Town, Old Northamptonians, Northampton Saints, Oundle Town, Brigstock, Brixworth",
        "Nottinghamshire": "Cavaliers and Carrington, Kimberley Institute, Caythorpe, Cuckney, Attenborough, Hucknall, Plumtree, Radcliffe on Trent",
        "Somerset": "Bath, Taunton, Clevedon, Keynsham, Bridgwater, Glastonbury, Weston-super-Mare, Lansdown",
        "Surrey": "Guildford, Wimbledon, Sutton, Esher, Weybridge, Reigate Priory, Banstead, Spencer",
        "Sussex": "Eastbourne, Bognor Regis, Three Bridges, Horsham, Brighton and Hove, Bexhill, East Grinstead, Preston Nomads",
        "Worcestershire": "Barnards Green, Bromsgrove, Redditch, Kidderminster, Pershore, Ombersley, Astwood Bank, Stourbridge",
        "Yorkshire": "Harrogate, York, Scarborough, Barnsley, Doncaster Town, Sheffield Collegiate, Pudsey St Lawrence, Cleckheaton"},
    "New Zealand": {
        "Auckland": "Takapuna, Suburbs New Lynn, North Shore, Parnell, Howick Pakuranga, Birkenhead City, Ellerslie, Cornwall",
        "Canterbury": "Heathcote, East Shirley, Burnside West, Sydenham, Old Boys Collegians, St Albans, Lancaster Park, Riccarton",
        "Central Districts": "Hawke's Bay, Manawatu, Nelson, Taranaki, Wairarapa, Whanganui, Marlborough, Horowhenua Kapiti",
        "Northern Districts": "Northland, Counties Manukau, Hamilton, Waikato Valley, Bay of Plenty, Poverty Bay, Thames Valley, Franklin",
        "Otago": "Taieri, North East Valley, University-Grange, Albion, Green Island, Carisbrook-Dunedin, North Otago, Southland",
        "Wellington": "North City, Collegians, Victoria University, Onslow, Petone, Upper Hutt, Johnsonville, Eastern Suburbs"},
    "Pakistan": {
        "Hyderabad Kingsmen": "Hyderabad, Jamshoro, Badin, Thatta, Mirpur Khas, Sanghar, Umerkot, Dadu",
        "Islamabad United": "Central Zone, East Zone, North Zone, West Zone, Haripur, Abbottabad, Gilgit, Skardu",
        "Karachi Kings": "Lyari, Orangi, Korangi, Malir, Landhi, Saddar, Nazimabad, Gulshan",
        "Lahore Qalandars": "Lahore, Kasur, Sheikhupura, Nankana Sahib, Okara, Gujranwala, Sialkot, Hafizabad",
        "Multan Sultans": "Multan, Khanewal, Vehari, Lodhran, Muzaffargarh, Sahiwal, Bahawalpur, Dera Ghazi Khan",
        "Peshawar Zalmi": "Peshawar, Charsadda, Nowshera, Mardan, Swabi, Swat, Khyber, Kohat",
        "Quetta Gladiators": "Quetta, Pishin, Chaman, Ziarat, Loralai, Sibi, Mastung, Khuzdar",
        "Rawalpindiz": "Rawalpindi, Jhelum, Attock, Chakwal, Murree, Talagang, Gujrat, Mandi Bahauddin"},
    "South Africa": {
        "Durban's Super Giants": "Pinetown, Chatsworth, Phoenix, Amanzimtoti, Umlazi, Westville, KwaMashu, Verulam",
        "Joburg Super Kings": "Soweto, Sandton, Randburg, Roodepoort, Alexandra, Midrand, Germiston, Krugersdorp",
        "MI Cape Town": "Durbanville, Bellville, Brackenfell, Claremont, Langa, Mitchells Plain, Pinelands, Rondebosch",
        "Paarl Royals": "Paarl, Stellenbosch, Worcester, Malmesbury, Ceres, Vredenburg, Hermanus, Caledon",
        "Pretoria Capitals": "Centurion, Mamelodi, Atteridgeville, Soshanguve, Laudium, Hatfield, Bronkhorstspruit, Hammanskraal",
        "Sunrisers Eastern Cape": "Gqeberha, Makhanda, Komani, Mthatha, Stutterheim, Jeffreys Bay, Port Alfred, Burgersdorp"},
    "Sri Lanka": {
        "Colombo Kaps": "Colombo, Gampaha, Kalutara, Puttalam, Kegalle, Ratnapura, Kurunegala, Galle",
        "Dambulla Sixers": "Matale, Anuradhapura, Polonnaruwa, Kurunegala, Trincomalee, Puttalam, Vavuniya, Batticaloa",
        "Galle Gallants": "Galle, Matara, Hambantota, Kalutara, Ratnapura, Monaragala, Badulla, Ampara",
        "Jaffna Kings": "Jaffna, Kilinochchi, Mullaitivu, Mannar, Vavuniya, Trincomalee, Batticaloa, Ampara",
        "Kandy Royals": "Kandy, Matale, Nuwara Eliya, Kegalle, Badulla, Kurunegala, Ratnapura, Monaragala"},
    "Bangladesh": {
        "Fortune Barishal": "Barishal, Bhola, Patuakhali, Pirojpur, Jhalokati, Barguna, Bakerganj, Banaripara",
        "Khulna Tigers": "Khulna, Jashore, Kushtia, Satkhira, Bagerhat, Jhenaidah, Magura, Narail",
        "Cumilla Warriors": "Laksam, Chandina, Daudkandi, Debidwar, Muradnagar, Burichong, Homna, Barura",
        "Chattogram Royals": "Chittagong, Cox's Bazar, Rangamati, Khagrachhari, Bandarban, Cumilla, Brahmanbaria, Chandpur",
        "Dhaka Capitals": "Dhaka, Gazipur, Narayanganj, Narsingdi, Manikganj, Munshiganj, Tangail, Faridpur",
        "Noakhali Express": "Begumganj, Chatkhil, Hatiya, Senbagh, Sonaimuri, Subarnachar, Kabirhat, Lakshmipur",
        "Rajshahi Warriors": "Rajshahi, Bogura, Pabna, Natore, Naogaon, Sirajganj, Joypurhat, Chapai Nawabganj",
        "Rangpur Riders": "Rangpur, Dinajpur, Kurigram, Gaibandha, Nilphamari, Lalmonirhat, Panchagarh, Thakurgaon",
        "Sylhet Titans": "Sylhet, Habiganj, Moulvibazar, Sunamganj, Beanibazar, Golapganj, Zakiganj, Jaintiapur"},
    "West Indies": {
        "Antigua and Barbuda Falcons": "St. John's, All Saints, Liberta, Bolans, Parham, Old Road, Jennings, Codrington",
        "Barbados Tridents": "Christ Church, St. James, St. Lucy, St. Michael, St. Peter, St. Thomas, St. George, St. Philip",
        "Guyana Amazon Warriors": "Georgetown, New Amsterdam, Linden, Bartica, Anna Regina, Lethem, Mabaruma, Fort Wellington",
        "Jamaica Kingsmen": "Kingston, Saint Andrew, Saint Catherine, Clarendon, Manchester, Saint Elizabeth, Westmoreland, Trelawny",
        "St Kitts and Nevis Patriots": "Saint George Basseterre, Saint Peter Basseterre, Saint Mary Cayon, Saint Anne Sandy Point, Saint Paul Charlestown, Saint John Figtree, Saint James Windward, Saint Thomas Lowland",
        "St Lucia Kings": "Castries, Gros Islet, Vieux Fort, Micoud, Dennery, Laborie, Choiseul, Canaries",
        "Trinbago Knight Riders": "Port of Spain, San Fernando, Chaguanas, Arima, Point Fortin, Princes Town, Siparia, Tobago"}}
# Sides whose owner and name changed are known by their place, here and in engine/home_league.py.
PLACES = (("Antigua", "Antigua"), ("Barbados", "Barbados"), ("Guyana", "Guyana"), ("Jamaica", "Jamaica"), ("St Kitts", "St Kitts"), ("St Lucia", "St Lucia"),
          ("Trin", "Trinidad"), ("Barish?al", "Barishal"), ("Chittagong|Chattogram", "Chattogram"), ("Comilla|Cumilla", "Cumilla"), ("Dhaka", "Dhaka"),
          ("Khulna", "Khulna"), ("Noakhali", "Noakhali"), ("Rajshahi", "Rajshahi"), ("Rangpur", "Rangpur"), ("Sylhet", "Sylhet"), ("Colombo", "Colombo"),
          ("Dambulla", "Dambulla"), ("Galle", "Galle"), ("Jaffna", "Jaffna"), ("Kandy", "Kandy"), ("Birmingham Bears", "Warwickshire"))


def place(side: str) -> str:
    """What a side is known by whatever it is called this year."""
    return next((to for word, to in PLACES if re.search(word, side)), side)


_BY_PLACE = {(nation, place(side)): names for nation, sides in _SIDES.items() for side, names in sides.items()}
_LEAGUE_BY_PLACE = {place(side): name for side, name in LEAGUES_OF.items()}


def clubs(nation: str, side: str) -> tuple:
    """The eight sides of the league he starts in."""
    names = _SIDES.get(nation, {}).get(side) or _BY_PLACE.get((nation, place(side)))
    return tuple(names.split(", ")) if names else OTHER


def league(nation: str, side: str) -> str:
    """What their league is called."""
    return LEAGUES_OF.get(side) or _LEAGUE_BY_PLACE.get(place(side)) or LEAGUES.get(nation, "District League")
