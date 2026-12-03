"""
URL configuration for servicio project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import path

from alertas.views import escanear, listar, revisar
from reportes_api.views import actualizar, auditoria_precios, consultar, demanda_por_hora, health, ranking, simular

urlpatterns = [
    path('admin/', admin.site.urls),
    # GET /health: el servicio responde que está vivo.
    path('health', health),
    # Reportes por zona (los dos exigen la credencial de servicio).
    path('reportes/zonas', ranking),
    path('reportes/zonas/<str:zona_id>/actualizar', actualizar),
    path('reportes/zonas/<str:zona_id>/demanda-por-hora', demanda_por_hora),
    path('reportes/zonas/<str:zona_id>', consultar),
    # Simulador de reglas del multiplicador (what-if sobre viajes reales).
    path('simulaciones/regla-multiplicador', simular),
    # Auditoría de precios: viajes con datos sospechosos.
    path('auditoria/precios', auditoria_precios),
    # Alertas de precio: anomalías detectadas, con estado de revisión.
    path('alertas/escanear', escanear),
    path('alertas', listar),
    path('alertas/<int:alerta_id>/revisar', revisar),
]
