"""Las pruebas no llaman a Google: el motor de mapas queda en Mapbox aunque backend/.env diga MAP_PROVIDER=google.
(Se fija antes de importar la app; cargar_env no pisa variables que ya existen.)"""
import os

os.environ["MAP_PROVIDER"] = "mapbox"
os.environ["GOOGLE_MAPS_API_KEY"] = ""
