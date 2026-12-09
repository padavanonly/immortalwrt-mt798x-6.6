cmake_minimum_required(VERSION 3.10)

PROJECT(rpcd-mod-clients C)

ADD_DEFINITIONS(-Os -Wall -Werror --std=gnu99 -g3 -Wmissing-declarations)

SET(CMAKE_SHARED_LIBRARY_LINK_C_FLAGS "")

IF (NOT DEFINED LIBNL_LIBS)
  FIND_LIBRARY(libnl NAMES libnl-3 libnl nl-3 nl-tiny nl)
  SET(LIBNL_LIBS ${libnl})
ENDIF()

ADD_LIBRARY(clients MODULE discover.c traffic.c webprobe.c)
TARGET_LINK_LIBRARIES(clients ubox ubus uci ${LIBNL_LIBS})
SET_TARGET_PROPERTIES(clients PROPERTIES OUTPUT_NAME clients PREFIX "")

INSTALL(TARGETS clients LIBRARY DESTINATION lib)
