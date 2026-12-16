/* SPDX-License-Identifier: Apache-2.0 */
#ifndef CLIENTS_H
#define CLIENTS_H

#include <netinet/in.h>
#include <stdbool.h>
#include <libubus.h>

int clients_traffic_init(struct ubus_context *ctx);
int clients_webprobe_init(struct ubus_context *ctx);
void clients_traffic_discover(void (*add)(int, const void *, const unsigned char *));
void clients_dhcp4_clients(void (*add)(const struct in_addr *, const unsigned char *));
bool clients_discover_leases_changed(void);

#endif
